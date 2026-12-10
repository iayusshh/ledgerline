import mongoose from 'mongoose';

export async function connectDb(uri: string): Promise<void> {
  if (uri === 'memory') {
    // Local-only convenience: a throwaway MongoDB so the app runs without Atlas. Data is lost on restart.
    const { MongoMemoryServer } = await import('mongodb-memory-server');
    const mem = await MongoMemoryServer.create();
    uri = mem.getUri('ledgerline');
    console.log('Using in-memory MongoDB (data resets on restart)');
  }
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 15_000 });
  } catch (err) {
    // Atlas answers a non-allowlisted IP with a TLS "internal error" alert, which looks unrelated.
    const hint = /bad auth|authentication failed/i.test(String(err))
      ? 'Wrong database username or password in MONGODB_URI.'
      : "Can't reach MongoDB. On Atlas, check Network Access allows this server's IP (0.0.0.0/0 for Render).";
    console.error(`MongoDB connection failed: ${hint}\n${(err as Error).message}`);
    process.exit(1);
  }
}
