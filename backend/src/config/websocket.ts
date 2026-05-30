import { IncomingMessage } from 'http';
import { WebSocket, WebSocketServer } from 'ws';
import jwt from 'jsonwebtoken';
import { AuthenticatedUser } from '../middlewares/auth';

const userSockets = new Map<number, Set<WebSocket>>();

export const initWebSocket = (wss: WebSocketServer) => {
  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    try {
      const url = new URL(req.url || '', `http://${req.headers.host || 'localhost'}`);
      const token = url.searchParams.get('token');

      if (!token) {
        ws.close(4001, 'Unauthorized: Token is missing');
        return;
      }

      const secret = process.env.JWT_ACCESS_SECRET || 'access_secret_key_12345';
      const decoded = jwt.verify(token, secret) as AuthenticatedUser;
      const userId = decoded.id;

      if (!userSockets.has(userId)) {
        userSockets.set(userId, new Set());
      }
      userSockets.get(userId)!.add(ws);
      console.log(`WebSocket client connected for user ${userId}. Total users: ${userSockets.size}`);

      ws.on('close', () => {
        const sockets = userSockets.get(userId);
        if (sockets) {
          sockets.delete(ws);
          if (sockets.size === 0) {
            userSockets.delete(userId);
          }
        }
        console.log(`WebSocket client disconnected for user ${userId}`);
      });

      ws.on('error', (err) => {
        console.error(`WebSocket error for user ${userId}:`, err);
      });

    } catch (error) {
      console.error('WebSocket connection authentication failed:', error);
      ws.close(4002, 'Unauthorized: Invalid token');
    }
  });
};

export const sendRealtimeNotification = (userId: number, payload: any) => {
  const sockets = userSockets.get(userId);
  if (sockets && sockets.size > 0) {
    const dataString = JSON.stringify(payload);
    sockets.forEach((ws) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(dataString);
      }
    });
    console.log(`Sent realtime notification to user ${userId}`);
  }
};
