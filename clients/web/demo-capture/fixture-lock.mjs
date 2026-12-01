import { createConnection, createServer } from 'node:net';

// All capture processes on this machine use the same fixture paths, even across checkouts.
const fixtureEndpoint = { host: '127.0.0.1', port: 47261 };
const fixtureBanner = 'Glassbox demo capture fixture lock\n';

function listenForContenders() {
  return new Promise((resolve, reject) => {
    const contenders = new Set();
    const listener = createServer((socket) => {
      contenders.add(socket);
      socket.on('error', () => socket.destroy());
      socket.once('close', () => contenders.delete(socket));
      socket.write(fixtureBanner);
    });
    listener.once('error', reject);
    listener.listen(fixtureEndpoint, () => {
      resolve(
        () =>
          new Promise((done, fail) => {
            listener.close((error) => (error === undefined ? done() : fail(error)));
            for (const socket of contenders) socket.destroySoon();
          }),
      );
    });
  });
}

async function waitForRelease(signal) {
  const socket = createConnection({ ...fixtureEndpoint, signal }).setEncoding('utf8');
  const unrelated = () => new Error(`Another process is using the demo fixture lock port ${fixtureEndpoint.port}.`);
  let banner = '';
  try {
    for await (const chunk of socket) {
      banner += chunk;
      if (!fixtureBanner.startsWith(banner)) throw unrelated();
    }
  } catch (error) {
    signal.throwIfAborted();
    // The previous owner can close between the failed bind and the connection.
    if (error.code !== 'ECONNREFUSED' && error.code !== 'ECONNRESET') throw error;
  } finally {
    socket.destroy();
  }
}

export async function acquireFixtureLock(signal) {
  const deadline = AbortSignal.timeout(300_000);
  const waiting = signal === undefined ? deadline : AbortSignal.any([deadline, signal]);
  while (true) {
    waiting.throwIfAborted();
    try {
      return await listenForContenders();
    } catch (error) {
      if (error.code !== 'EADDRINUSE') throw error;
      await waitForRelease(waiting);
    }
  }
}
