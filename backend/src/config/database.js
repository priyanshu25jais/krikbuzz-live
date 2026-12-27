import mongoose from 'mongoose'

export async function connectDatabase() {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required')
  try {
    await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 })
  } catch (error) {
    throw new Error(`MongoDB connection failed (${error.name}). Check MONGODB_URI and database availability.`)
  }
}

export const disconnectDatabase = () => mongoose.disconnect()
