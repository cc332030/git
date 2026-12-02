class MirrorError extends Error {
  constructor(message) {
    super(message)
    this.name = 'MirrorError'
  }
}

class HttpError extends MirrorError {
  constructor(status, url, body = '', method = 'GET') {
    super(`HTTP ${status} from ${method} ${url}${body ? `: ${body.slice(0, 300)}` : ''}`)
    this.name = 'HttpError'
    this.status = status
    this.body = body
    this.method = method
    this.url = url
  }
}

class RepositoryNotFoundError extends MirrorError {
  constructor(url, body = '') {
    super(`repository not found from GET ${url}${body ? `: ${body.slice(0, 300)}` : ''}`)
    this.name = 'RepositoryNotFoundError'
    this.status = 404
    this.isRepositoryLookup = true
  }
}

module.exports = { MirrorError, HttpError, RepositoryNotFoundError }
