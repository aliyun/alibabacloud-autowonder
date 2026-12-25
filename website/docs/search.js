const form = document.querySelector('[role="search"]')
const input = form.querySelector('input')
const guides = document.querySelector('#guides')
const matches = document.querySelector('#matches')
const status = matches.querySelector('h2')
const results = matches.querySelector('div')
let index

// 按需读取同站文章，直接用当前标题、正文和图片说明建立搜索索引。
async function sections(link) {
  const response = await fetch(link.href)
  if (!response.ok) throw new Error(response.status)
  const doc = new DOMParser().parseFromString(await response.text(), 'text/html')
  const entries = []
  for (const node of doc.querySelector('article').children) {
    if (node.matches('h1,h2,h3,h4')) {
      entries.push({
        title: node.textContent,
        manual: link.textContent,
        href: link.href + (node.id ? '#' + node.id : ''),
        text: ''
      })
    } else if (entries.length && !node.matches('nav')) {
      entries.at(-1).text += (node.querySelector('img')?.alt || node.textContent.trim()) + ' '
    }
  }
  return entries
}

function render(entry, term) {
  const link = document.createElement('a')
  link.href = entry.href
  const manual = document.createElement('small')
  if (entry.title !== entry.manual) manual.textContent = entry.manual
  const excerpt = document.createElement('p')
  const start = Math.max(0, entry.text.toLowerCase().indexOf(term) - 22)
  excerpt.textContent = (start ? '…' : '') + entry.text.slice(start, start + 90)
    + (entry.text.length > start + 90 ? '…' : '')
  link.append(manual, entry.title, excerpt)
  return link
}

async function search() {
  const term = input.value.trim().toLowerCase()
  guides.hidden = Boolean(term)
  matches.hidden = !term
  results.replaceChildren()
  if (!term) return
  status.textContent = '正在查找…'
  try {
    index ??= Promise.all([...guides.querySelectorAll('h3 a')].map(sections))
    const entries = (await index).flat()
    if (term !== input.value.trim().toLowerCase()) return
    const found = entries.filter(entry => (entry.title + entry.text).toLowerCase().includes(term))
    status.textContent = found.length ? '找到 ' + found.length + ' 条结果' : '没有找到相关内容，请换个关键词'
    results.replaceChildren(...found.map(entry => render(entry, term)))
  } catch {
    index = null
    status.textContent = '手册加载失败，请重试或直接浏览手册'
  }
}

form.hidden = false
form.addEventListener('submit', event => {
  event.preventDefault()
  search()
})
input.addEventListener('input', search)
matches.querySelector('button').addEventListener('click', () => {
  input.value = ''
  search()
  input.focus()
})
window.addEventListener('pageshow', search)
