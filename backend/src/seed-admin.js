import { connectDatabase, disconnectDatabase } from './config/database.js'
import { User } from './models/User.js'
import { seedAdmin } from './services/admin.js'

try {
  await connectDatabase()
  await User.init()
  console.log(await seedAdmin() ? 'Admin created.' : 'Account exists. No changes made.')
} catch {
  console.error('Admin initialization failed. Check database access, ADMIN_EMAIL and ADMIN_PASSWORD.')
  process.exitCode = 1
} finally {
  await disconnectDatabase()
}
