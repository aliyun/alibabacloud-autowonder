const contents = document.querySelector('details')
const compact = matchMedia('(max-width: 760px)')
function adaptContents() {
  contents.open = !compact.matches
}
adaptContents()
compact.addEventListener('change', adaptContents)

const links = [...contents.querySelectorAll('a')]
const headings = links.map(link => document.getElementById(link.hash.slice(1)))
let selected
function updateContents() {
  const top = document.querySelector('header').offsetHeight + 56
  const index = headings.findLastIndex(heading => heading.getBoundingClientRect().top <= top)
  const active = links[index]
  if (active === selected) return
  selected?.removeAttribute('aria-current')
  selected = active
  if (!active) return
  active.setAttribute('aria-current', 'location')
  const panel = contents.parentElement
  if (!compact.matches && !contents.matches(':hover, :focus-within')) {
    const offset = active.offsetTop - panel.scrollTop
    if (offset < 0 || offset + active.offsetHeight > panel.clientHeight) {
      panel.scrollTop = active.offsetTop - panel.clientHeight / 2
    }
  }
}
window.addEventListener('scroll', updateContents, { passive: true })
window.addEventListener('resize', updateContents)
updateContents()

const viewer = document.querySelector('dialog')
const original = viewer.querySelector('a')
const picture = viewer.querySelector('img')
for (const link of document.querySelectorAll('.zoom')) {
  link.addEventListener('click', event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || !viewer.showModal) return
    event.preventDefault()
    original.href = picture.src = link.href
    picture.alt = link.querySelector('img').alt
    viewer.showModal()
  })
}
viewer.addEventListener('click', event => {
  if (event.target === viewer) viewer.close()
})

for (const code of document.querySelectorAll('pre code')) {
  const button = document.createElement('button')
  button.textContent = '复制'
  button.setAttribute('aria-live', 'polite')
  code.before(button)
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(code.textContent)
      button.textContent = '已复制'
    } catch {
      const range = document.createRange()
      range.selectNodeContents(code)
      getSelection().removeAllRanges()
      getSelection().addRange(range)
      button.textContent = '已选中，请手动复制'
    }
    setTimeout(() => { button.textContent = '复制' }, 2000)
  })
}
