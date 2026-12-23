// Loaded into the program by a test: with every SIGUSR2 its clock is 16 minutes further.
const now = Date.now
let ahead = 0
Date.now = () => now() + ahead
process.on('SIGUSR2', () => { ahead += 16 * 60e3 })
