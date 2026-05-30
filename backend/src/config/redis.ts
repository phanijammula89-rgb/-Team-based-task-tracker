import Redis from 'ioredis';

const redisUrl = process.env.REDIS_URL || 'redis://127.0.0.1:6379';
const redis = new Redis(redisUrl, {
  maxRetriesPerRequest: null,
  lazyConnect: true,
  enableOfflineQueue: false
});

redis.connect().catch((err) => {
  console.error('Redis Connection Failed:', err.message);
});

let isRedisOfflineLogged = false;

redis.on('connect', () => {
  console.log('Connected to Redis successfully');
  isRedisOfflineLogged = false;
});

redis.on('error', (err: any) => {
  if (err.code === 'ECONNREFUSED') {
    if (!isRedisOfflineLogged) {
      console.warn('Redis server is offline. Falling back to direct database queries.');
      isRedisOfflineLogged = true;
    }
  } else {
    console.error('Redis runtime error:', err);
  }
});

export const getCache = async (key: string): Promise<string | null> => {
  if (redis.status !== 'ready') return null;
  try {
    return await redis.get(key);
  } catch (error) {
    console.error('Redis Get Cache Error:', error);
    return null;
  }
};

export const setCache = async (key: string, value: any, ttlSeconds: number = 300): Promise<void> => {
  if (redis.status !== 'ready') return;
  try {
    await redis.set(key, JSON.stringify(value), 'EX', ttlSeconds);
  } catch (error) {
    console.error('Redis Set Cache Error:', error);
  }
};

export const invalidateCachePattern = async (pattern: string): Promise<void> => {
  if (redis.status !== 'ready') return;
  try {
    let cursor = '0';
    do {
      const [newCursor, keys] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 100);
      cursor = newCursor;
      if (keys.length > 0) {
        await redis.del(...keys);
      }
    } while (cursor !== '0');
  } catch (error) {
    console.error('Redis Invalidate Cache Error:', error);
  }
};

export default redis;
