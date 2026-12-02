function logError(context, error) {
  console.error(`ERROR: ${context}: ${error && error.message ? error.message : error}`)
}

module.exports = { logError }
