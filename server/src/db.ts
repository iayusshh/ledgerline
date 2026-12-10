import mongoose from 'mongoose';

export async function connectDb(uri: string): Promise<void> {
  if (uri === 'memory') {
    // Local-only convenience: a throwaway MongoDB so the app runs without Atlas. Data is lost on restart.
    const { MongoMemoryServer } = await import('mongodb-memory-server');
    const mem = await MongoMemoryServer.create();
    uri = mem.getUri('ledgerline');
    console.log('Using in-memory MongoDB (data resets on restart)');
  }
  await mongoose.connect(uri);
}
