const { MirrorError } = require('../errors')

function parseConfigObject(value) {
  if (value && typeof value === 'object') return value
  if (typeof value !== 'string' || !value.trim()) return null
  const raw = value.trim()
  if (raw.startsWith('{') || raw.startsWith('[')) {
    try { return JSON.parse(raw) } catch { /* 继续按平铺格式解析 */ }
  }
  if (!raw.includes('=')) return null
  const object = {}
  for (const pair of raw.split(',')) {
    const index = pair.indexOf('=')
    if (index === -1) continue
    const key = pair.slice(0, index).trim()
    const item = pair.slice(index + 1).trim()
    if (key) object[key] = item
  }
  return Object.keys(object).length ? object : null
}

function flattenedIndexes(env) {
  const indexes = new Set()
  for (const name of Object.keys(env)) {
    const match = /^DESTINATIONS_(\d+)_(.+)$/.exec(name)
    if (match) indexes.add(match[1])
  }
  return [...indexes].sort((a, b) => Number(a) - Number(b))
}

function readDestinations(env = process.env) {
  const indexes = flattenedIndexes(env)
  let value

  if (indexes.length) {
    value = indexes.map(index => {
      const prefix = `DESTINATIONS_${index}_`
      const object = {}
      for (const [name, raw] of Object.entries(env)) {
        if (name.startsWith(prefix)) {
          const key = name.slice(prefix.length)
          object[key] = parseConfigObject(raw) ?? raw
        }
      }
      return object
    })
  } else {
    value = parseConfigObject(env.DESTINATIONS || '')
  }

  const valid = item => item && typeof item === 'object' && !Array.isArray(item)
  if (!Array.isArray(value) || value.length === 0 || !value.every(valid)) {
    throw new MirrorError('DESTINATIONS must be a non-empty array of destination objects')
  }
  return value
}

module.exports = { readDestinations }
