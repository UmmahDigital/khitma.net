import { AddressInfo, connect, createServer, Socket } from 'node:net';
import { Page } from '@playwright/test';

/**
 * Sends the page's Firestore requests through a forwarder whose connections can be cut without the browser noticing, as
 * happens on poor connections: requests fail, but there is no `offline` event. (`context.setOffline` sends one, and
 * leaves the request that waits for changes open.)
 */
export async function forwardFirestore(page: Page) {
  const sockets = new Set<Socket>();
  let passing = true;
  const server = createServer((socket) => {
    socket.on('error', () => {});
    if (!passing) {
      socket.destroy();
      return;
    }
    const firestore = connect(8080, '127.0.0.1');
    firestore.on('error', () => socket.destroy());
    firestore.on('close', () => socket.destroy());
    socket.on('close', () => {
      sockets.delete(socket);
      firestore.destroy();
    });
    sockets.add(socket);
    socket.pipe(firestore).pipe(socket);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await page.route(/^http:\/\/localhost:8080\//, (route) =>
    route.continue({ url: route.request().url().replace('localhost:8080', `127.0.0.1:${port}`) })
  );
  const drop = () => sockets.forEach((socket) => socket.destroy());
  return {
    cut() {
      passing = false;
      drop();
    },
    restore() {
      passing = true;
    },
    close() {
      server.close();
      drop();
    },
  };
}
