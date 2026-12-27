// 把 URL 映射为(refname 安全的) git remote 名称：只保留字母数字和连字符，
// 避免 : / . 等字符影响 refs/remotes/<name>/<branch> 的合法性。
function sanitizeRemoteName(url) {
  return String(url)
    .toLowerCase()
    .replace(/\.git$/i, '')
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/^-+|-+$/g, '')
}

module.exports = { sanitizeRemoteName }
