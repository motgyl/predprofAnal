import http from 'node:http'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const PORT = Number(process.env.API_PORT || 3001)
const DATA_DIR = path.join(__dirname, 'data')
const LEADERBOARD_PATH = path.join(DATA_DIR, 'leaderboard.csv')
const SETTINGS_PATH = path.join(DATA_DIR, 'settings.csv')
const EXAMPLE_PATH = path.join(__dirname, 'example.csv')
const DEFAULT_FORM_URL = 'https://forms.yandex.com/u/69cbac9449363974b63292dd'

const FALLBACK_ROWS = [
  { surname: 'Иванов', score: 96 },
  { surname: 'Петрова', score: 91 },
  { surname: 'Смирнов', score: 88 },
]

function createId() {
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`
}

function parseScore(value) {
  const normalized = String(value ?? '').replace(',', '.').trim()
  if (!normalized) {
    return null
  }

  const parsed = Number(normalized)
  return Number.isFinite(parsed) ? parsed : null
}

function parseDelimitedLine(line, delimiter) {
  const cells = []
  let current = ''
  let insideQuotes = false

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]
    const next = line[index + 1]

    if (char === '"') {
      if (insideQuotes && next === '"') {
        current += '"'
        index += 1
      } else {
        insideQuotes = !insideQuotes
      }
      continue
    }

    if (char === delimiter && !insideQuotes) {
      cells.push(current.trim())
      current = ''
      continue
    }

    current += char
  }

  cells.push(current.trim())
  return cells
}

function detectDelimiter(headerLine) {
  const delimiters = [';', ',', '\t']
  let best = { delimiter: ';', count: 0 }

  delimiters.forEach((delimiter) => {
    const count = headerLine.split(delimiter).length
    if (count > best.count) {
      best = { delimiter, count }
    }
  })

  return best.delimiter
}

function parseCsv(text) {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  if (lines.length < 2) {
    return []
  }

  const delimiter = detectDelimiter(lines[0])
  const headers = parseDelimitedLine(lines[0], delimiter)

  return lines.slice(1).map((line) => {
    const values = parseDelimitedLine(line, delimiter)
    return headers.reduce((acc, header, index) => {
      acc[header] = values[index] ?? ''
      return acc
    }, {})
  })
}

function getRecordKey(record, aliases) {
  return Object.keys(record).find((key) => {
    const normalized = key.toLowerCase().trim()
    return aliases.some((alias) => normalized.includes(alias))
  })
}

function normalizeRows(records) {
  const nameAliases = ['фам', 'фио', 'surname', 'name']
  const scoreAliases = ['бал', 'score', 'points', 'итог']

  const rows = records
    .map((record) => {
      const nameKey = getRecordKey(record, nameAliases)
      const scoreKey = getRecordKey(record, scoreAliases)
      const surname = String(record[nameKey] ?? '').trim()
      const score = parseScore(record[scoreKey])

      if (!surname || score === null) {
        return null
      }

      return { surname, score }
    })
    .filter(Boolean)

  const unique = new Map()
  rows.forEach((row) => {
    unique.set(row.surname.toLowerCase(), row)
  })

  return Array.from(unique.values()).sort(
    (a, b) => b.score - a.score || a.surname.localeCompare(b.surname, 'ru'),
  )
}

function encodeCsvCell(value) {
  return `"${String(value ?? '').replaceAll('"', '""')}"`
}

async function writeLeaderboard(rows) {
  const body = ['Фамилия;Баллы', ...rows.map((row) => `${encodeCsvCell(row.surname)};${encodeCsvCell(row.score)}`)].join(
    '\n',
  )
  await writeFile(LEADERBOARD_PATH, `${body}\n`, 'utf-8')
}

async function writeSettings(formUrl) {
  const body = ['key;value', `${encodeCsvCell('form_url')};${encodeCsvCell(formUrl)}`].join('\n')
  await writeFile(SETTINGS_PATH, `${body}\n`, 'utf-8')
}

async function readLeaderboard() {
  const text = await readFile(LEADERBOARD_PATH, 'utf-8')
  const records = parseCsv(text)
  const normalized = normalizeRows(records)

  return normalized.map((row) => ({ ...row, id: createId() }))
}

async function readFormUrl() {
  const text = await readFile(SETTINGS_PATH, 'utf-8')
  const records = parseCsv(text)
  const formUrlRecord = records.find((record) => String(record.key).trim() === 'form_url')
  const formUrl = String(formUrlRecord?.value ?? '').trim()
  return formUrl || DEFAULT_FORM_URL
}

async function importExampleCsv() {
  const text = await readFile(EXAMPLE_PATH, 'utf-8')
  const records = parseCsv(text)
  const rows = normalizeRows(records)

  if (!rows.length) {
    throw new Error('В example.csv не найдены колонки с ФИО/фамилией и баллами.')
  }

  await writeLeaderboard(rows)
  return rows.map((row) => ({ ...row, id: createId() }))
}

async function ensureDataFiles() {
  await mkdir(DATA_DIR, { recursive: true })

  if (!existsSync(SETTINGS_PATH)) {
    await writeSettings(DEFAULT_FORM_URL)
  }

  if (!existsSync(LEADERBOARD_PATH)) {
    if (existsSync(EXAMPLE_PATH)) {
      try {
        await importExampleCsv()
        return
      } catch {
        await writeLeaderboard(FALLBACK_ROWS)
        return
      }
    }

    await writeLeaderboard(FALLBACK_ROWS)
  }
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    let raw = ''

    request.on('data', (chunk) => {
      raw += chunk
      if (raw.length > 1_000_000) {
        reject(new Error('Payload too large'))
        request.destroy()
      }
    })

    request.on('end', () => {
      if (!raw) {
        resolve({})
        return
      }

      try {
        resolve(JSON.parse(raw))
      } catch {
        reject(new Error('Invalid JSON'))
      }
    })

    request.on('error', reject)
  })
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
  })
  response.end(JSON.stringify(payload))
}

const server = http.createServer(async (request, response) => {
  if (!request.url) {
    sendJson(response, 400, { error: 'Bad request' })
    return
  }

  const { pathname } = new URL(request.url, 'http://localhost')

  try {
    if (request.method === 'GET' && pathname === '/api/state') {
      const [rows, formUrl] = await Promise.all([readLeaderboard(), readFormUrl()])
      sendJson(response, 200, { rows, formUrl })
      return
    }

    if (request.method === 'PUT' && pathname === '/api/rows') {
      const payload = await readJsonBody(request)
      const rows = normalizeRows(Array.isArray(payload.rows) ? payload.rows : [])
      await writeLeaderboard(rows)
      sendJson(response, 200, { rows: rows.map((row) => ({ ...row, id: createId() })) })
      return
    }

    if (request.method === 'PUT' && pathname === '/api/form-url') {
      const payload = await readJsonBody(request)
      const formUrl = String(payload.formUrl ?? '').trim()
      if (!formUrl) {
        sendJson(response, 400, { error: 'formUrl is required' })
        return
      }

      await writeSettings(formUrl)
      sendJson(response, 200, { formUrl })
      return
    }

    if (request.method === 'POST' && pathname === '/api/import-example') {
      const rows = await importExampleCsv()
      sendJson(response, 200, { rows })
      return
    }

    sendJson(response, 404, { error: 'Not found' })
  } catch (error) {
    sendJson(response, 500, { error: error instanceof Error ? error.message : 'Unknown error' })
  }
})

await ensureDataFiles()
server.listen(PORT, '0.0.0.0', () => {
  console.log(`CSV API listening on http://localhost:${PORT}`)
})
