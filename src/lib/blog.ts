// Build/server only. Add a post with one content/blog/<slug>.md file; use the
// sample's front matter, blank-line-separated paragraphs, ##/### headings
// and [label](/local-path) links. Raw HTML is displayed as text.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SITE_URL } from './seo.ts'

export interface BlogPost {
  slug: string
  title: string
  description: string
  published: string
  updated: string
  body: string
}

const AUTHOR = 'Hussain Sehorewala'
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!))
const inline = (text: string) => escapeHtml(text).replace(/\[([^\]\n]+)\]\((\/[a-z0-9][a-z0-9/_-]*)\)/gi, '<a href="$2">$1</a>')
const dateIsValid = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function readBlogPosts(directory = 'content/blog'): BlogPost[] {
  return readdirSync(directory).filter((name) => name.endsWith('.md')).map((name) => {
    const slug = name.slice(0, -3)
    const source = readFileSync(join(directory, name), 'utf8').replace(/\r\n/g, '\n')
    const match = /^---\n([\s\S]*?)\n---\n([\s\S]+)$/.exec(source)
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || !match) throw new Error(`Invalid blog post: ${name}`)
    const fields = new Map<string, string>()
    for (const line of match[1].split('\n')) {
      const field = /^(title|description|published|updated):[ \t]*(.+)$/.exec(line)
      if (!field || fields.has(field[1])) throw new Error(`Invalid blog front matter: ${name}`)
      fields.set(field[1], field[2].trim())
    }
    const title = fields.get('title') ?? ''
    const description = fields.get('description') ?? ''
    const published = fields.get('published') ?? ''
    const updated = fields.get('updated') ?? ''
    const body = match[2].trim()
    if (!title || !description || !body || !dateIsValid(published) || !dateIsValid(updated) || updated < published) {
      throw new Error(`Blog post requires title, description, body and valid published/updated dates: ${name}`)
    }
    return { slug, title, description, published, updated, body }
  }).sort((a, b) => b.published.localeCompare(a.published) || a.slug.localeCompare(b.slug))
}

export const postPath = (post: BlogPost) => `/blog/${post.slug}`
const date = (value: string) => `<time datetime="${value}">${value}</time>`

function markdown(body: string) {
  return body.split(/\n[ \t]*\n/).map((block) => {
    const heading = /^(#{2,3}) (.+)$/.exec(block)
    if (!heading) return `<p>${inline(block)}</p>`
    const tag = `h${heading[1].length}`
    return `<${tag}>${inline(heading[2])}</${tag}>`
  }).join('\n')
}

export function renderBlog(posts: BlogPost[], post?: BlogPost) {
  const canonical = `${SITE_URL}${post ? postPath(post) : '/blog'}`
  const title = escapeHtml(post ? `${post.title} — ChartGenie` : 'ChartGenie Blog')
  const description = escapeHtml(post?.description ?? 'Practical guides to choosing, making, and sharing charts.')
  const jsonLd = post && JSON.stringify({
    '@context': 'https://schema.org', '@type': 'Article',
    headline: post.title, description: post.description, mainEntityOfPage: canonical,
    datePublished: post.published, dateModified: post.updated,
    author: { '@type': 'Person', name: AUTHOR },
  }).replace(/</g, '\\u003c')
  const content = post
    ? `<article><h1>${escapeHtml(post.title)}</h1><p>By ${AUTHOR} · Published ${date(post.published)} · Updated ${date(post.updated)}</p>${markdown(post.body)}</article>`
    : `<h1>ChartGenie Blog</h1><ul>${posts.map((item) =>
        `<li><h2><a href="${postPath(item)}">${escapeHtml(item.title)}</a></h2>${date(item.published)}<p>${escapeHtml(item.description)}</p></li>`,
      ).join('')}</ul>`
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <meta name="description" content="${description}">
  <link rel="canonical" href="${canonical}">
  <meta property="og:type" content="${post ? 'article' : 'website'}">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">
  <meta property="og:url" content="${canonical}">
  <meta property="og:site_name" content="ChartGenie">
  ${post ? `<meta name="author" content="${AUTHOR}">
  <meta property="article:published_time" content="${post.published}">
  <meta property="article:modified_time" content="${post.updated}">
  <script type="application/ld+json">${jsonLd}</script>` : ''}
  <style>body{max-width:68ch;margin:2rem auto;padding:0 1rem;font:1rem/1.6 system-ui,sans-serif}header{border-bottom:1px solid #aaa;padding-bottom:1rem}h1,h2,h3{line-height:1.25}</style>
</head>
<body><header><nav aria-label="Site"><a href="/">ChartGenie</a> · <a href="/blog">Blog</a></nav></header><main>${content}</main></body>
</html>`
}
