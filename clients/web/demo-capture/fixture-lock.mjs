import { createConnection, createServer } from 'node:net';

// All capture processes on this machine use the same fixture paths, even across checkouts.
const fixtureHost = '127.0.0.1';
const fixturePort = 47261;
const fixtureBanner = 'Glassbox demo capture fixture lock\n';

function listenForContenders(port) {
  return new Promise((resolve, reject) => {
    const contenders = new Set();
    const listener = createServer((socket) => {
      contenders.add(socket);
      socket.on('error', () => socket.destroy());
      socket.once('close', () => contenders.delete(socket));
      socket.write(fixtureBanner);
    });
    listener.once('error', reject);
    listener.listen({ host: fixtureHost, port }, () => {
      resolve({
        port: listener.address().port,
        release: () =>
          new Promise((done, fail) => {
            listener.close((error) => (error === undefined ? done() : fail(error)));
            for (const socket of contenders) socket.destroySoon();
          }),
      });
    });
  });
}

// GB2-GENWGQ: keep the test owner bound while publishing its kernel-assigned port to contenders.
export async function bindIsolatedFixtureLock() {
  const first = await listenForContenders(0);
  if (first.port !== fixturePort) return first;
  // Some kernels can allocate the fixed capture port. Keep it bound until a different port is assigned.
  try {
    return await listenForContenders(0);
  } finally {
    await first.release();
  }
}

async function waitForRelease(port, signal) {
  const socket = createConnection({ host: fixtureHost, port, signal }).setEncoding('utf8');
  const unrelated = () => new Error(`Another process is using the demo fixture lock port ${port}.`);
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

export async function acquireFixtureLock(signal, port = fixturePort) {
  const deadline = AbortSignal.timeout(300_000);
  const waiting = signal === undefined ? deadline : AbortSignal.any([deadline, signal]);
  while (true) {
    waiting.throwIfAborted();
    try {
      const { release } = await listenForContenders(port);
      return release;
    } catch (error) {
      if (error.code !== 'EADDRINUSE') throw error;
      await waitForRelease(port, waiting);
    }
  }
}
