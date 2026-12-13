// T2: authored WAVs and a fixture model boundary. The actual worker handles
// validation, queue ownership and result messages without loading weights.
import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';
import { emptyMeeting, LIMITS, MODELS } from '../../src/core.mjs';
import { encodeWav } from '../../src/wav.mjs';

let fixtureNumber = 0;
const key = Symbol.for('minuta.test.model-loader');
const modelModule = 'data:text/javascript,' + encodeURIComponent(`
  export const env = { backends: { onnx: { wasm: {} } } };
  export const pipeline = (...args) => globalThis[Symbol.for('minuta.test.model-loader')](...args);
`);
const workerUrl = new URL('../../src/ai.worker.mjs', import.meta.url);
const workerPrefix = `${workerUrl.href}?worker=`;
const loaderModule = 'data:text/javascript,' + encodeURIComponent(`
  export async function resolve(specifier, context, nextResolve) {
    if (specifier === '@huggingface/transformers' && context.parentURL?.startsWith(${JSON.stringify(workerPrefix)})) {
      return { url: ${JSON.stringify(modelModule)}, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  }
`);
register(loaderModule, import.meta.url);

async function worker(t, initialize = async () => async () => ({ text: ' Texto de prueba. ' })) {
  const calls = [], messages = [];
  const names = ['self', 'postMessage', key];
  const previous = names.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
  t.after(() => names.forEach((name, i) => {
    if (previous[i]) Object.defineProperty(globalThis, name, previous[i]);
    else Reflect.deleteProperty(globalThis, name);
  }));
  globalThis.self = {};
  globalThis.postMessage = message => messages.push(message);
  globalThis[key] = (...args) => { calls.push(args); return initialize(...args); };
  await import(`${workerPrefix}${fixtureNumber++}`);
  const meeting = { ...emptyMeeting('authored-1', '2026-12-01T10:00:00.000Z'),
    notes: 'Decisión: enviar la versión revisada el viernes.' };
  return {
    calls, messages,
    send(id, kind, blob, language = meeting.language) {
      return globalThis.self.onmessage({ data: { id, kind, blob, meeting: { ...meeting, language } } });
    },
  };
}

const wav = amplitude => new Blob([encodeWav(new Float32Array(4000).fill(amplitude))]);

test('silent and invalid WAVs are rejected before the transcription model initializes', async t => {
  const w = await worker(t);
  await w.send('silence', 'voice', wav(0));
  await w.send('malformed', 'voice', new Blob(['invalid']));
  assert.deepEqual(w.messages.map(({ type, id, code }) => [type, id, code]),
    [['error', 'silence', 'SILENT_AUDIO'], ['error', 'malformed', 'LOCAL_AI_FAILED']]);
  assert.equal(w.calls.length, 0);
});

test('valid audio initializes the declared model once and reuses it with the requested language', async t => {
  const inputs = [];
  const w = await worker(t, async () => async (samples, options) => {
    inputs.push({ count: samples.length, language: options.language });
    return { text: ' Texto de prueba. ' };
  });
  await w.send('first', 'voice', wav(0.1));
  await w.send('second', 'voice', wav(0.1));
  assert.equal(w.calls.length, 1);
  const [task, model, options] = w.calls[0];
  assert.equal(task, 'automatic-speech-recognition');
  assert.equal(model, MODELS.voice.id);
  assert.equal(options.revision, MODELS.voice.revision);
  assert.deepEqual(inputs, Array(2).fill({ count: 4000, language: 'spanish' }));
  assert.deepEqual(w.messages.filter(message => message.type === 'result').map(({ id, text }) => [id, text]),
    [['first', 'Texto de prueba.'], ['second', 'Texto de prueba.']]);
});

test('a concurrent request stays isolated and failed loading releases the worker', async t => {
  const loading = Promise.withResolvers();
  const started = Promise.withResolvers();
  const w = await worker(t, () => { started.resolve(); return loading.promise; });
  const voice = w.send('voice', 'voice', wav(0.1));
  await started.promise;
  await w.send('other', 'notes');
  loading.reject(new Error('Authored unavailable-model fixture'));
  await voice;
  await w.send('notes', 'notes');
  assert.deepEqual(w.messages.map(({ type, id, code }) => [type, id, code]),
    [['error', 'other', 'BUSY'], ['error', 'voice', 'LOCAL_AI_FAILED'], ['result', 'notes', undefined]]);
  assert.match(w.messages.at(-1).text, /versión revisada el viernes/);
  assert.equal(w.calls.length, 1);
});

test('invalid transcript outputs receive a transcript error without discarding the initialized model', async t => {
  const outputs = [null, { text: [] }, { text: '   ' }, { text: 'a'.repeat(LIMITS.transcript + 1) }, { text: ' Recovered. ' }];
  const w = await worker(t, async () => async () => outputs.shift());
  for (const id of ['absent', 'wrong-type', 'blank', 'oversize', 'recovered']) {
    await w.send(id, 'voice', wav(0.1));
  }
  assert.deepEqual(w.messages.filter(message => message.type === 'error').map(({ id, code }) => [id, code]),
    ['absent', 'wrong-type', 'blank', 'oversize'].map(id => [id, 'TRANSCRIPT_LIMIT']));
  assert.equal(w.messages.at(-1).text, 'Recovered.');
  assert.equal(w.calls.length, 1);
});

test('a later voice job retries initialization and reuses the successful model across languages', async t => {
  let attempts = 0;
  const languages = [];
  const w = await worker(t, async () => {
    if (++attempts === 1) throw new Error('Authored initialization failure');
    return async (_samples, { language }) => {
      languages.push(language);
      return { text: language === 'spanish' ? 'Listo.' : 'Ready.' };
    };
  });
  await w.send('initial', 'voice', wav(0.1));
  await w.send('retry', 'voice', wav(0.1));
  await w.send('other-language', 'voice', wav(0.1), 'english');
  assert.deepEqual(languages, ['spanish', 'english']);
  assert.deepEqual(w.messages.filter(message => message.type === 'result').map(({ id, text }) => [id, text]),
    [['retry', 'Listo.'], ['other-language', 'Ready.']]);
  assert.equal(w.calls.length, 2);
});
