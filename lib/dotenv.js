// What `npm start` loads before the server: .env, when there is one. With none it says nothing, where
// `node --env-file-if-exists` says ".env not found", which reads as something gone wrong.
// A variable already set keeps its value, as with --env-file.
try { process.loadEnvFile(); } catch (e) { if (e.code !== 'ENOENT') throw e; }
