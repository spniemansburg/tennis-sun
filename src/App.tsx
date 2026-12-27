import { useEffect, useMemo, useRef, useState } from 'react'
import { CourtScene } from './scene/CourtScene'
import { compassLabel, dateFromDayOfYear, dayOfYear, daysInYear, formatDayLabel, formatInZone, localDateString, localMinutes, minutesLabel, zonedLocalToDate } from './geo'
import { scoreColor, scoreCourts, daylightSamples } from './scoring'
import { atmosphereFor, solarArc, sunAt, sunTimes, sundialTrackGradient } from './solar'
import { loadSurroundings, makeCustomCourts, plaswijckSite, searchPlaces } from './site'
import { groundAttribution } from './osmGround'
import type { CourtScore, GroundLayer, Handedness, SiteModel } from './types'
import './index.css'

function withCourtFences(site: SiteModel): SiteModel {
  const fences = site.fences.map((fence) => [...fence])
  const banks = new Map<string, typeof site.courts>()
  for (const court of site.courts) {
    const list = banks.get(court.bank) ?? []
    list.push(court)
    banks.set(court.bank, list)
  }
  for (const courts of banks.values()) {
    const bearing = courts[0].lengthBearing
    const along = { east: Math.sin((bearing * Math.PI) / 180), north: Math.cos((bearing * Math.PI) / 180) }
    const across = { east: Math.sin(((bearing + 90) * Math.PI) / 180), north: Math.cos(((bearing + 90) * Math.PI) / 180) }
    let minA = Infinity
    let maxA = -Infinity
    let minC = Infinity
    let maxC = -Infinity
    for (const court of courts) {
      const a = court.east * along.east + court.north * along.north
      const c = court.east * across.east + court.north * across.north
      minA = Math.min(minA, a - site.courtSize.length / 2 - 3.4)
      maxA = Math.max(maxA, a + site.courtSize.length / 2 + 3.4)
      minC = Math.min(minC, c - site.courtSize.width / 2 - 3.2)
      maxC = Math.max(maxC, c + site.courtSize.width / 2 + 3.2)
    }
    const corner = (a: number, c: number): [number, number] => [
      along.east * a + across.east * c,
      along.north * a + across.north * c,
    ]
    fences.push([corner(minA, minC), corner(maxA, minC), corner(maxA, maxC), corner(minA, maxC), corner(minA, minC)])
  }
  return { ...site, fences }
}

function ServeDiagram({ score, handed }: { score: CourtScore; handed: Handedness }) {
  const end = score.bestEnd === 'A' ? score.endA : score.endB
  const rel = end.sunRelative
  const rad = ((rel - 90) * Math.PI) / 180
  const sx = 90 + Math.cos(rad) * 62
  const sy = 78 + Math.sin(rad) * 62
  return (
    <svg className="serve-diagram" viewBox="0 0 180 150" role="img" aria-label="Serve direction and sun angle">
      <rect x="48" y="18" width="84" height="114" rx="4" fill="#c45134" />
      <rect x="58" y="28" width="64" height="94" fill="none" stroke="#f7f4ee" strokeWidth="1.4" />
      <line x1="48" y1="75" x2="132" y2="75" stroke="#1d2420" strokeWidth="2" />
      <circle cx="90" cy="124" r="5" fill="#fff8ee" />
      <text x="90" y="144" textAnchor="middle" fontSize="9" fill="#5c5348">Server</text>
      <line x1="90" y1="118" x2="90" y2="40" stroke="#fff8ee" strokeWidth="1.5" markerEnd="url(#arrow)" />
      <circle cx={sx} cy={sy} r="8" fill="#f0b429" />
      <text x={sx} y={sy - 12} textAnchor="middle" fontSize="9" fill="#7a4b12">Sun</text>
      <text x="12" y="78" fontSize="9" fill="#5c5348">{handed === 'right' ? 'L' : 'R'}</text>
      <text x="160" y="78" fontSize="9" fill="#5c5348">{handed === 'right' ? 'R' : 'L'}</text>
    </svg>
  )
}

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const sceneRef = useRef<CourtScene | null>(null)
  const detailRef = useRef<HTMLElement>(null)
  const [site, setSite] = useState<SiteModel>(() => withCourtFences(plaswijckSite))
  const [dateStr, setDateStr] = useState(() => localDateString(new Date(), 'Europe/Amsterdam'))
  const [minutes, setMinutes] = useState(() => {
    const now = localMinutes(new Date(), 'Europe/Amsterdam')
    const sun = sunAt(new Date(), 51.9577594, 4.4834365)
    return sun.altitude > 2 ? now : 14 * 60
  })
  const [playing, setPlaying] = useState(false)
  const [handed, setHanded] = useState<Handedness>('right')
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [sheetOpen, setSheetOpen] = useState(() => window.innerWidth >= 920)
  const [menuOpen, setMenuOpen] = useState(false)
  const [customOpen, setCustomOpen] = useState(false)
  const [scrubDay, setScrubDay] = useState<number | null>(null)
  const pendingDateRef = useRef<string | null>(null)
  const dateRafRef = useRef(0)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<{ display_name: string; lat: string; lon: string }[]>([])
  const [bearing, setBearing] = useState(38.6)
  const [courtCount, setCourtCount] = useState(2)
  const [status, setStatus] = useState('')
  const [webglError, setWebglError] = useState('')
  const [groundLayer, setGroundLayer] = useState<GroundLayer>('satellite')
  const [osmOpacity, setOsmOpacity] = useState(0.92)

  const instant = useMemo(() => zonedLocalToDate(dateStr, minutes, site.timezone), [dateStr, minutes, site.timezone])
  const sun = useMemo(() => sunAt(instant, site.lat, site.lon), [instant, site.lat, site.lon])
  const times = useMemo(() => sunTimes(dateStr, site.lat, site.lon, site.timezone), [dateStr, site.lat, site.lon, site.timezone])
  const scores = useMemo(() => scoreCourts(site, sun, handed), [site, sun, handed])
  const samples = useMemo(
    () => daylightSamples(
      site,
      handed,
      (minute) => sunAt(zonedLocalToDate(dateStr, minute, site.timezone), site.lat, site.lon),
      dateStr,
    ),
    [site, dateStr, handed],
  )
  const selected = scores.find((score) => score.courtId === selectedId) ?? null
  const selectedCourt = site.courts.find((court) => court.id === selectedId) ?? null
  const best = scores[0]
  const bestCourt = site.courts.find((court) => court.id === best?.courtId)
  const noonHour = times.solarNoon ? localMinutes(times.solarNoon, site.timezone) / 60 : 13
  const atmosphere = atmosphereFor(sun.altitude, minutes / 60, noonHour)
  const year = Number(dateStr.slice(0, 4))
  const dayIndex = dayOfYear(dateStr)
  const yearDays = daysInYear(year)
  const timeTrack = useMemo(
    () => sundialTrackGradient(dateStr, site.lat, site.lon, site.timezone),
    [dateStr, site.lat, site.lon, site.timezone],
  )

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    try {
      const scene = new CourtScene(canvas)
      sceneRef.current = scene
      if (import.meta.env.DEV) {
        ;(window as unknown as { __courtScene?: CourtScene }).__courtScene = scene
      }
      scene.setPickHandler((courtId) => {
        setSelectedId(courtId)
        setSheetOpen(true)
        scene.focusCourt(courtId)
      })
      const onResize = () => scene.resize()
      window.addEventListener('resize', onResize)
      return () => {
        window.removeEventListener('resize', onResize)
        scene.dispose()
        sceneRef.current = null
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'WebGL is unavailable'
      const frame = requestAnimationFrame(() => setWebglError(message))
      return () => cancelAnimationFrame(frame)
    }
  }, [])

  useEffect(() => {
    const scene = sceneRef.current
    if (!scene) return
    scene.setSite(site)
  }, [site])

  useEffect(() => {
    const scene = sceneRef.current
    if (!scene) return
    const today = solarArc(dateStr, site.lat, site.lon, site.timezone)
    const arcYear = dateStr.slice(0, 4)
    scene.setSkyArcs(
      today,
      solarArc(`${arcYear}-06-21`, site.lat, site.lon, site.timezone),
      solarArc(`${arcYear}-12-21`, site.lat, site.lon, site.timezone),
      `${arcYear}|${site.lat}|${site.lon}|${site.timezone}`,
    )
  }, [site, dateStr])

  useEffect(() => {
    const scene = sceneRef.current
    if (!scene) return
    scene.setGroundLayer(groundLayer)
    scene.setOsmOpacity(osmOpacity)
  }, [groundLayer, osmOpacity, site])

  useEffect(() => {
    const scene = sceneRef.current
    if (!scene) return
    scene.setSun(sun, atmosphere)
    scene.setScores(scores, selectedId)
    scene.setFloodlights(sun.altitude < 2)
  }, [sun, atmosphere, scores, selectedId])

  useEffect(() => {
    if (!playing) return
    const timer = window.setInterval(() => {
      setMinutes((current) => (current + 2) % (24 * 60))
    }, 80)
    return () => window.clearInterval(timer)
  }, [playing])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (customOpen) {
        setCustomOpen(false)
        return
      }
      if (menuOpen) {
        setMenuOpen(false)
        return
      }
      if (selectedId !== null) {
        setSelectedId(null)
        return
      }
      if (sheetOpen) setSheetOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [customOpen, menuOpen, selectedId, sheetOpen])

  useEffect(() => {
    if (selectedId === null) return
    detailRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [selectedId, sheetOpen])

  useEffect(() => () => {
    if (dateRafRef.current) cancelAnimationFrame(dateRafRef.current)
  }, [])

  const jumpTo = (date: Date | null) => {
    if (!date) return
    setMinutes(localMinutes(date, site.timezone))
  }

  const chooseCourt = (courtId: number) => {
    setSelectedId(courtId)
    setSheetOpen(true)
    sceneRef.current?.focusCourt(courtId)
  }

  const runSearch = async () => {
    setStatus('Searching…')
    try {
      const found = await searchPlaces(query)
      const seen = new Set<string>()
      const unique = found.filter((item) => {
        if (seen.has(item.display_name)) return false
        seen.add(item.display_name)
        return true
      })
      setResults(unique)
      setStatus(unique.length ? '' : 'No places found')
    } catch {
      setStatus('Place search is unavailable right now')
    }
  }

  const loadCustom = async (lat: number, lon: number, label: string) => {
    setStatus('Loading nearby buildings and trees…')
    let buildings: SiteModel['buildings'] = []
    let trees: SiteModel['trees'] = []
    let note = 'Nearby buildings and trees loaded from OpenStreetMap.'
    try {
      const surroundings = await loadSurroundings(lat, lon)
      buildings = surroundings.buildings
      trees = surroundings.trees
    } catch {
      note = 'Surroundings could not be loaded, so this view shows the courts and the sun only.'
    }
    const next: SiteModel = {
      name: label.split(',')[0] || 'Custom courts',
      address: label,
      lat,
      lon,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Amsterdam',
      complex: [],
      buildings,
      trees,
      fences: [],
      courts: makeCustomCourts(bearing, courtCount),
      courtSize: { length: 23.77, width: 10.97 },
      custom: true,
      surroundingsNote: note,
    }
    setSite(withCourtFences(next))
    setSelectedId(null)
    setCustomOpen(false)
    setStatus('')
    sceneRef.current?.resetCamera()
  }

  const commitDate = (next: string) => {
    pendingDateRef.current = next
    if (dateRafRef.current) return
    dateRafRef.current = requestAnimationFrame(() => {
      dateRafRef.current = 0
      const value = pendingDateRef.current
      if (value) setDateStr(value)
    })
  }

  const scrubToDay = (day: number) => {
    setScrubDay(day)
    commitDate(dateFromDayOfYear(year, day))
  }

  const goToday = () => {
    setScrubDay(null)
    setDateStr(localDateString(new Date(), site.timezone))
    setMinutes(localMinutes(new Date(), site.timezone))
  }

  const shownDay = scrubDay ?? dayIndex
  const shownDate = scrubDay == null ? dateStr : dateFromDayOfYear(year, scrubDay)

  return (
    <div className="app">
      <canvas ref={canvasRef} className="scene" />
      {webglError && <div className="fatal">This prototype needs WebGL. {webglError}</div>}

      <header className="topbar">
        <div className="brand">
          <p className="eyebrow">Serve sun</p>
          <h1>{site.name}</h1>
          <p className="sub">{site.address}</p>
        </div>
        <div className="sun-readout">
          <strong>{atmosphere.label}</strong>
          <span>{formatInZone(instant, site.timezone, { weekday: 'short', hour: '2-digit', minute: '2-digit' })}</span>
          <span>Az {Math.round(sun.bearing)}° {compassLabel(sun.bearing)}</span>
          <span>El {sun.altitude.toFixed(1)}°</span>
        </div>
        <div className="top-actions">
          <button className={handed === 'right' ? 'chip active' : 'chip'} onClick={() => setHanded('right')}>Right-handed</button>
          <button className={handed === 'left' ? 'chip active' : 'chip'} onClick={() => setHanded('left')}>Left-handed</button>
          <button className="chip" onClick={() => setCustomOpen(true)}>Any location</button>
          <div className="layer-switch" role="group" aria-label="Ground layer">
            {([
              ['satellite', 'Satellite'],
              ['osm', 'OSM'],
              ['off', 'Off'],
            ] as const).map(([value, label]) => (
              <button
                key={value}
                className={groundLayer === value ? 'chip active' : 'chip'}
                aria-pressed={groundLayer === value}
                onClick={() => setGroundLayer(value)}
              >
                {label}
              </button>
            ))}
          </div>
          {site.custom && (
            <button className="chip" onClick={() => { setSite(withCourtFences(plaswijckSite)); setSelectedId(null); sceneRef.current?.resetCamera() }}>
              Plaswijck
            </button>
          )}
        </div>
        <button
          className="icon-btn menu-btn"
          aria-label="More controls"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((open) => !open)}
        >
          More
        </button>
      </header>

      {best && bestCourt && !sheetOpen && (
        <button className="courts-pill" onClick={() => setSheetOpen(true)}>
          <span>Best courts</span>
          <strong>{bestCourt.name}</strong>
          <b style={{ background: scoreColor(best.bestScore) }}>{best.bestScore}</b>
        </button>
      )}

      {sheetOpen && (
        <button className="sheet-backdrop" aria-label="Close courts" onClick={() => { setSheetOpen(false); setSelectedId(null) }} />
      )}

      <aside className={sheetOpen ? 'panel open' : 'panel'}>
        <div className="panel-head">
          <button className="sheet-handle" onClick={() => { setSheetOpen(false); setSelectedId(null) }} aria-expanded={sheetOpen}>
            Hide courts
          </button>
          <button className="panel-close" onClick={() => { setSelectedId(null); setSheetOpen(false) }} aria-label="Close courts">
            Close
          </button>
        </div>
        {best && bestCourt && (
          <button className="best-card" onClick={() => chooseCourt(best.courtId)}>
            <span className="rank">Best now</span>
            <strong>{bestCourt.name} · End {best.bestEnd}</strong>
            <span>{bestCourt.axisNote}</span>
            <em style={{ color: scoreColor(best.bestScore) }}>{best.bestScore}</em>
          </button>
        )}
        {selected && selectedCourt && (
          <section className="detail" ref={detailRef}>
            <div className="detail-head">
              <h2>{selectedCourt.name}</h2>
              <button className="chip" onClick={() => setSelectedId(null)}>Close details</button>
            </div>
            <p>{selectedCourt.axisNote}. End A serves toward {Math.round(selectedCourt.endA.serveBearing)}°, End B toward {Math.round(selectedCourt.endB.serveBearing)}°.</p>
            <div className="detail-body">
              <ServeDiagram score={selected} handed={handed} />
              <div className="detail-stats">
                <div className="ends">
                  {([selected.endA, selected.endB] as const).map((end) => (
                    <article key={end.end} className={selected.bestEnd === end.end ? 'end best' : 'end'}>
                      <header>
                        <strong>End {end.end}</strong>
                        <b style={{ color: scoreColor(end.score) }}>{end.score}</b>
                      </header>
                      <p>{end.summary}</p>
                      <small>Glare {end.glare} · shade {Math.round(end.shade * 100)}%</small>
                    </article>
                  ))}
                </div>
              </div>
            </div>
            <dl className="solar-stats">
              <div><dt>Sunrise</dt><dd>{times.sunrise ? formatInZone(times.sunrise, site.timezone, { hour: '2-digit', minute: '2-digit' }) : '—'}</dd></div>
              <div><dt>Solar noon</dt><dd>{formatInZone(times.solarNoon, site.timezone, { hour: '2-digit', minute: '2-digit' })}</dd></div>
              <div><dt>Sunset</dt><dd>{times.sunset ? formatInZone(times.sunset, site.timezone, { hour: '2-digit', minute: '2-digit' }) : '—'}</dd></div>
              <div><dt>Azimuth</dt><dd>{sun.bearing.toFixed(1)}°</dd></div>
              <div><dt>Elevation</dt><dd>{sun.altitude.toFixed(1)}°</dd></div>
            </dl>
            <p className="hint">Right-handers are scored for the sun on the left. Left-handers flip that preference. A serve into the sun, especially between 12° and 68°, loses the most points.</p>
          </section>
        )}
        <ol className="rank-list">
          {scores.map((score, index) => {
            const court = site.courts.find((item) => item.id === score.courtId)
            if (!court) return null
            return (
              <li key={score.courtId}>
                <button className={selectedId === score.courtId ? 'rank-row active' : 'rank-row'} onClick={() => chooseCourt(score.courtId)}>
                  <span className="place">{index + 1}</span>
                  <span>
                    <strong>{court.name}</strong>
                    <small>{court.bankLabel} · serve End {score.bestEnd}</small>
                  </span>
                  <b style={{ background: scoreColor(score.bestScore) }}>{score.bestScore}</b>
                </button>
              </li>
            )
          })}
        </ol>
        {site.surroundingsNote && <p className="hint">{site.surroundingsNote}</p>}
        <p className="attrib">{groundAttribution(groundLayer, site.lat, site.lon)}</p>
      </aside>

      <footer className="dock" onPointerDown={(event) => event.stopPropagation()}>
        <div className="date-step">
          <span className="date-label">{formatDayLabel(shownDate)}</span>
          <label className="scrub date-scrub dock-date-scrub">
            <input
              type="range"
              min={1}
              max={yearDays}
              value={shownDay}
              aria-label="Day of year"
              onChange={(event) => scrubToDay(Number(event.target.value))}
            />
          </label>
          <button type="button" className="today-btn" onClick={goToday}>Today</button>
        </div>
        <div className="quality" aria-hidden="true">
          {samples.map((sample) => (
            <span key={sample.minute} style={{ background: scoreColor(sample.score) }} title={`${minutesLabel(sample.minute)} · ${sample.score}`} />
          ))}
        </div>
        <label className="scrub time-scrub">
          <span>{minutesLabel(minutes)}</span>
          <input
            type="range"
            min={0}
            max={1439}
            value={minutes}
            aria-label="Time of day"
            style={{ background: timeTrack }}
            onChange={(event) => setMinutes(Number(event.target.value))}
          />
        </label>
      </footer>

      {menuOpen && (
        <div className="menu-layer" onClick={() => setMenuOpen(false)}>
          <div className="menu-sheet" role="dialog" aria-label="More controls" onClick={(event) => event.stopPropagation()}>
            <div className="menu-head">
              <strong>Controls</strong>
              <button className="chip" onClick={() => setMenuOpen(false)}>Close</button>
            </div>
            <div className="menu-block">
              <p>Hand</p>
              <div className="menu-row">
                <button className={handed === 'right' ? 'chip active' : 'chip'} onClick={() => setHanded('right')}>Right-handed</button>
                <button className={handed === 'left' ? 'chip active' : 'chip'} onClick={() => setHanded('left')}>Left-handed</button>
              </div>
            </div>
            <div className="menu-block">
              <p>Ground</p>
              <div className="layer-switch" role="group" aria-label="Ground layer">
                {([
                  ['satellite', 'Satellite'],
                  ['osm', 'OSM'],
                  ['off', 'Off'],
                ] as const).map(([value, label]) => (
                  <button
                    key={value}
                    className={groundLayer === value ? 'chip active' : 'chip'}
                    aria-pressed={groundLayer === value}
                    onClick={() => setGroundLayer(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <label className="osm-opacity">
                <span>Map {Math.round(osmOpacity * 100)}%</span>
                <input
                  type="range"
                  min={0.15}
                  max={1}
                  step={0.01}
                  value={osmOpacity}
                  disabled={groundLayer === 'off'}
                  aria-label="Ground layer opacity"
                  onChange={(event) => setOsmOpacity(Number(event.target.value))}
                />
              </label>
            </div>
            <div className="menu-block">
              <p>Time</p>
              <div className="menu-row">
                <button className="play" onClick={() => setPlaying((value) => !value)}>{playing ? 'Pause' : 'Play'}</button>
                <button className="chip" onClick={() => jumpTo(times.sunrise)}>Sunrise</button>
                <button className="chip" onClick={() => jumpTo(times.solarNoon)}>Noon</button>
                <button className="chip" onClick={() => jumpTo(times.sunset)}>Sunset</button>
                <button className="chip" onClick={goToday}>Now</button>
              </div>
            </div>
            <div className="menu-block">
              <p>Season</p>
              <div className="menu-row">
                <button className={dateStr.endsWith('-03-20') ? 'chip active' : 'chip'} onClick={() => { setScrubDay(null); setDateStr(`${year}-03-20`) }}>Mar 20</button>
                <button className={dateStr.endsWith('-06-21') ? 'chip active' : 'chip'} onClick={() => { setScrubDay(null); setDateStr(`${year}-06-21`) }}>Jun 21</button>
                <button className={dateStr.endsWith('-09-22') ? 'chip active' : 'chip'} onClick={() => { setScrubDay(null); setDateStr(`${year}-09-22`) }}>Sep 22</button>
                <button className={dateStr.endsWith('-12-21') ? 'chip active' : 'chip'} onClick={() => { setScrubDay(null); setDateStr(`${year}-12-21`) }}>Dec 21</button>
              </div>
              <label className="scrub date-scrub">
                <span>{formatDayLabel(dateStr)}</span>
                <input
                  type="range"
                  min={1}
                  max={yearDays}
                  value={shownDay}
                  aria-label="Day of year"
                  onChange={(event) => scrubToDay(Number(event.target.value))}
                />
              </label>
            </div>
            <div className="menu-row">
              <button className="chip" onClick={() => { setMenuOpen(false); setCustomOpen(true) }}>Any location</button>
              {site.custom && (
                <button className="chip" onClick={() => { setSite(withCourtFences(plaswijckSite)); setSelectedId(null); setMenuOpen(false); sceneRef.current?.resetCamera() }}>
                  Plaswijck
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {customOpen && (
        <div className="modal" role="dialog" aria-label="Try any location">
          <div className="modal-card">
            <h2>Try any location</h2>
            <p>Search a club or address, set the court bearing, and the sun score follows that place.</p>
            <div className="search-row">
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Club or address" />
              <button onClick={runSearch}>Search</button>
            </div>
            <ul className="results">
              {results.map((result) => (
                <li key={`${result.lat},${result.lon}`}>
                  <button onClick={() => loadCustom(Number(result.lat), Number(result.lon), result.display_name)}>{result.display_name}</button>
                </li>
              ))}
            </ul>
            <label>Court bearing {bearing.toFixed(1)}°
              <input type="range" min={0} max={359} step={0.5} value={bearing} onChange={(event) => setBearing(Number(event.target.value))} />
            </label>
            <label>Courts
              <input type="range" min={1} max={6} value={courtCount} onChange={(event) => setCourtCount(Number(event.target.value))} />
              <span>{courtCount}</span>
            </label>
            {status && <p className="hint">{status}</p>}
            <button className="chip" onClick={() => setCustomOpen(false)}>Close</button>
          </div>
        </div>
      )}
    </div>
  )
}
