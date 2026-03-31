import { useEffect, useMemo, useState } from 'react'

const ADMIN_AUTH_KEY = 'predprof-admin-auth'
const DEFAULT_FORM_URL = 'https://forms.yandex.com/u/69cbac9449363974b63292dd'
const ADMIN_PASSWORD = 'predprof2026'

const SAMPLE_DATA = [
  { id: '1', surname: 'Иванов', score: 96 },
  { id: '2', surname: 'Петрова', score: 91 },
  { id: '3', surname: 'Смирнов', score: 88 },
]

function createId() {
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`
}

function parseScore(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null
  }

  if (typeof value !== 'string') {
    return null
  }

  const normalized = value.replace(',', '.').trim()
  if (!normalized) {
    return null
  }

  const parsed = Number(normalized)
  return Number.isFinite(parsed) ? parsed : null
}

function normalizeRows(rows) {
  const unique = new Map()

  rows.forEach((row) => {
    const surname = String(row?.surname ?? '').trim()
    const score = parseScore(row?.score)

    if (!surname || score === null) {
      return
    }

    unique.set(surname.toLowerCase(), {
      id: row?.id || createId(),
      surname,
      score,
    })
  })

  return Array.from(unique.values()).sort(
    (a, b) => b.score - a.score || a.surname.localeCompare(b.surname, 'ru'),
  )
}

export default function App() {
  const isAdminRoute = typeof window !== 'undefined' && window.location.pathname === '/admin'

  const [rows, setRows] = useState(SAMPLE_DATA)
  const [formUrl, setFormUrl] = useState(DEFAULT_FORM_URL)
  const [formUrlDraft, setFormUrlDraft] = useState(DEFAULT_FORM_URL)
  const [isLoading, setIsLoading] = useState(true)

  const [isAdminOpen, setIsAdminOpen] = useState(() => {
    if (typeof window === 'undefined' || window.location.pathname !== '/admin') {
      return false
    }

    return sessionStorage.getItem(ADMIN_AUTH_KEY) === 'open'
  })

  const [adminPassword, setAdminPassword] = useState('')
  const [search, setSearch] = useState('')
  const [newSurname, setNewSurname] = useState('')
  const [newScore, setNewScore] = useState('')
  const [status, setStatus] = useState('Загружаем данные из CSV...')

  useEffect(() => {
    let cancelled = false

    async function loadState() {
      try {
        const response = await fetch('/api/state')
        if (!response.ok) {
          throw new Error('Ошибка загрузки')
        }

        const payload = await response.json()
        const nextRows = normalizeRows(Array.isArray(payload.rows) ? payload.rows : [])
        const nextFormUrl = String(payload.formUrl ?? '').trim() || DEFAULT_FORM_URL

        if (!cancelled) {
          setRows(nextRows.length ? nextRows : SAMPLE_DATA)
          setFormUrl(nextFormUrl)
          setFormUrlDraft(nextFormUrl)
          setStatus('Данные загружены из CSV.')
        }
      } catch {
        if (!cancelled) {
          setStatus('Не удалось загрузить CSV. Показаны резервные данные.')
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false)
        }
      }
    }

    loadState()

    return () => {
      cancelled = true
    }
  }, [])

  const filteredRows = useMemo(() => {
    const query = search.trim().toLowerCase()

    return rows.filter((row) => !query || row.surname.toLowerCase().includes(query))
  }, [rows, search])

  async function saveRows(nextRows, successText) {
    const normalized = normalizeRows(nextRows)

    setRows(normalized)

    try {
      const response = await fetch('/api/rows', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rows: normalized }),
      })

      if (!response.ok) {
        throw new Error('Ошибка сохранения')
      }

      const payload = await response.json()
      const serverRows = normalizeRows(Array.isArray(payload.rows) ? payload.rows : normalized)
      setRows(serverRows)
      setStatus(successText)
      return true
    } catch {
      setStatus('Не удалось сохранить изменения в CSV.')
      return false
    }
  }

  function handleAdminLogin(event) {
    event.preventDefault()

    if (adminPassword.trim() !== ADMIN_PASSWORD) {
      setStatus('Неверный пароль админки.')
      return
    }

    setIsAdminOpen(true)
    setAdminPassword('')
    sessionStorage.setItem(ADMIN_AUTH_KEY, 'open')
    setStatus('Вход выполнен.')
  }

  function handleAdminLogout() {
    setIsAdminOpen(false)
    setAdminPassword('')
    sessionStorage.removeItem(ADMIN_AUTH_KEY)
    setStatus('Вы вышли из админки.')
  }

  async function handleUrlSave() {
    const nextUrl = formUrlDraft.trim()
    if (!nextUrl) {
      setStatus('Ссылка не должна быть пустой.')
      return
    }

    try {
      const response = await fetch('/api/form-url', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ formUrl: nextUrl }),
      })

      if (!response.ok) {
        throw new Error('Ошибка сохранения ссылки')
      }

      setFormUrl(nextUrl)
      setStatus('Ссылка на форму сохранена в CSV.')
    } catch {
      setStatus('Не удалось сохранить ссылку в CSV.')
    }
  }

  async function handleAddParticipant(event) {
    event.preventDefault()

    const score = parseScore(newScore)
    if (!newSurname.trim() || score === null) {
      setStatus('Укажите фамилию и корректный балл.')
      return
    }

    const surname = newSurname.trim()
    const nextRows = [...rows]
    const existingIndex = nextRows.findIndex((row) => row.surname.toLowerCase() === surname.toLowerCase())

    if (existingIndex >= 0) {
      nextRows[existingIndex] = { ...nextRows[existingIndex], score }
    } else {
      nextRows.push({ id: createId(), surname, score })
    }

    const saved = await saveRows(nextRows, 'Участник сохранен в CSV.')
    if (saved) {
      setNewSurname('')
      setNewScore('')
    }
  }

  async function handleImportExample() {
    try {
      const response = await fetch('/api/import-example', {
        method: 'POST',
      })

      const payload = await response.json()

      if (!response.ok) {
        setStatus(payload?.error || 'Ошибка импорта из example.csv.')
        return
      }

      const nextRows = normalizeRows(Array.isArray(payload.rows) ? payload.rows : [])
      setRows(nextRows)
      setStatus('Данные импортированы из example.csv и сохранены в CSV хранилище.')
    } catch {
      setStatus('Не удалось импортировать example.csv.')
    }
  }

  return (
    <div className="page-shell">
      <main className="container">
        <section className="hero-card">
          <div>
            <span className="badge">Олимпиадный лидерборд</span>
            <h1>Таблица лидеров</h1>
            <p className="hero-text">Кнопка формы и список результатов участников.</p>
            <div className="hero-actions">
              <a className="primary-button" href={formUrl} target="_blank" rel="noreferrer">
                Перейти в Яндекс Форму
              </a>
            </div>
          </div>
        </section>

        <section className={`grid-layout${isAdminRoute ? '' : ' single-column'}`}>
          <div className="panel">
            <div className="section-heading">
              <h2>Результаты</h2>
              <p>Поиск по фамилии.</p>
            </div>

            <div className="controls-grid" style={{ gridTemplateColumns: '1fr' }}>
              <input
                className="text-input"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Поиск по фамилии"
              />
            </div>

            <div className="table-wrapper">
              <table>
                <thead>
                  <tr>
                    <th>Место</th>
                    <th>Фамилия</th>
                    <th>Баллы</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRows.length ? (
                    filteredRows.map((row, index) => (
                      <tr key={row.id}>
                        <td>{index + 1}</td>
                        <td>{row.surname}</td>
                        <td>{row.score}</td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan="3" className="empty-state">
                        {isLoading ? 'Загрузка...' : 'Ничего не найдено.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {isAdminRoute ? (
            <aside className="side-column">
              <section className="panel">
                <div className="section-heading">
                  <h2>Админка</h2>
                  <p>Скрытый доступ только по адресу /admin.</p>
                </div>

                {isAdminOpen ? (
                  <>
                    <div className="admin-header">
                      <span className="admin-badge">Доступ открыт</span>
                      <button className="secondary-button" type="button" onClick={handleAdminLogout}>
                        Выйти
                      </button>
                    </div>

                    <div className="button-stack">
                      <button className="secondary-button" type="button" onClick={handleImportExample}>
                        Импорт из example.csv
                      </button>
                    </div>

                    <div className="admin-block">
                      <label className="field-label" htmlFor="form-link">
                        Ссылка на Яндекс Форму
                      </label>
                      <input
                        id="form-link"
                        className="text-input"
                        value={formUrlDraft}
                        onChange={(event) => setFormUrlDraft(event.target.value)}
                        placeholder="https://forms.yandex.ru/..."
                      />
                      <button className="secondary-button" type="button" onClick={handleUrlSave}>
                        Сохранить ссылку
                      </button>
                    </div>

                    <div className="admin-block">
                      <div className="section-heading">
                        <h2>Добавить участника</h2>
                      </div>

                      <form className="manual-form" onSubmit={handleAddParticipant}>
                        <input
                          className="text-input"
                          value={newSurname}
                          onChange={(event) => setNewSurname(event.target.value)}
                          placeholder="Фамилия"
                        />
                        <input
                          className="text-input"
                          value={newScore}
                          onChange={(event) => setNewScore(event.target.value)}
                          placeholder="Баллы"
                          inputMode="numeric"
                        />
                        <button className="primary-button" type="submit">
                          Сохранить
                        </button>
                      </form>
                    </div>
                  </>
                ) : (
                  <form className="manual-form" onSubmit={handleAdminLogin}>
                    <input
                      className="text-input"
                      type="password"
                      autoComplete="current-password"
                      value={adminPassword}
                      onChange={(event) => setAdminPassword(event.target.value)}
                      placeholder="Пароль админки"
                    />
                    <button className="primary-button" type="submit">
                      Войти
                    </button>
                  </form>
                )}
              </section>

              <section className="panel status-panel">
                <strong>Статус</strong>
                <p>{status}</p>
              </section>
            </aside>
          ) : null}
        </section>
      </main>
    </div>
  )
}
