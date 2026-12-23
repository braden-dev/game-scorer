import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft, Check, CircleHelp, Crown, Dices, Play, Radio, RotateCcw,
  Sparkles, Trophy, Users, Volume2, VolumeX,
} from '../ui/icons.js'
import { GameGlyph } from '../ui/glyphs/index.jsx'
import { buzz, getPrefs, playSound, setPrefs } from '../fx/index.js'
import Odometer from '../ui/Odometer.jsx'
import Modal from '../components/Modal.jsx'
import PlayerChip from '../components/PlayerChip.jsx'
import VictoryStage from '../components/VictoryStage.jsx'
import { SettingsForm } from '../components/fields.jsx'
import { filterPeople } from '../components/People.jsx'
import JoinTableModal from '../live/JoinTableModal.jsx'
import farkleDef from './farkle.jsx'
import { VirtualDiceTray } from './VirtualDiceTray.jsx'
import {
  applyRollToTurn,
  BOT_PROFILES,
  chooseBotMove,
  chooseBotPiggyback,
  commitVirtualTurn,
  createPiggybackTurn,
  createTurnState,
  createVirtualFarkleGame,
  DEFAULT_VIRTUAL_SETTINGS,
  evaluateRollSelection,
  getPiggybackEligibility,
  lockSelectedDice,
  toScorebookGame,
} from './virtualFarkleEngine.js'

const VIRTUAL_SETTINGS_FIELDS = [
  ...farkleDef.settingsFields,
  {
    key: 'piggyback',
    label: 'Allow piggybacking',
    type: 'toggle',
    onLabel: 'On — ride previous roll',
    offLabel: 'Off — fresh 6 dice',
    help: 'Players already on the board can build on the previous player’s banked points using their remaining dice.',
  },
]

/**
 * Full standalone Virtual Farkle screen: Solo, Pass & Play, or Vs. AI Bots.
 */
export default function VirtualFarkle({
  roster = [],
  crews = [],
  onAddToRoster,
  onSaveToScorebook,
  onStartLive,
  onJoinLive,
  onBack,
}) {
  const activeRoster = useMemo(() => filterPeople(roster), [roster])
  const [mode, setMode] = useState(onStartLive ? 'live' : 'bots') // 'live' | 'pass' | 'bots' | 'solo'
  const [selectedIds, setSelectedIds] = useState(() => (activeRoster[0] ? [activeRoster[0].id] : []))
  const [selectedBotIds, setSelectedBotIds] = useState(['bot_ben'])
  const [guestName, setGuestName] = useState('')
  const [settings, setSettings] = useState({ ...DEFAULT_VIRTUAL_SETTINGS })
  const [showSettings, setShowSettings] = useState(false)
  const [joinOpen, setJoinOpen] = useState(false)

  const [game, setGame] = useState(null)
  const [turn, setTurn] = useState(() => createTurnState())
  const [rolling, setRolling] = useState(false)
  const [moment, setMoment] = useState(null)
  const [botNote, setBotNote] = useState(null)
  const [showRules, setShowRules] = useState(false)
  const [dismissVictory, setDismissVictory] = useState(false)
  const [savedId, setSavedId] = useState(null)
  const [muted, setMuted] = useState(() => getPrefs().sound === 'off')

  const timersRef = useRef([])
  const pendingRollRef = useRef(null)
  const rollSafetyRef = useRef(null)
  const schedule = (fn, ms) => {
    const t = setTimeout(fn, ms)
    timersRef.current.push(t)
    return t
  }
  const clearTimers = () => {
    for (const t of timersRef.current) clearTimeout(t)
    timersRef.current = []
    if (rollSafetyRef.current) clearTimeout(rollSafetyRef.current)
    rollSafetyRef.current = null
    pendingRollRef.current = null
  }
  useEffect(() => clearTimers, [])

  const toggleMute = () => {
    const next = !muted
    setMuted(next)
    setPrefs({ sound: next ? 'off' : 'moments' })
  }

  const toggleRosterPerson = (id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const toggleBot = (botId) => {
    setSelectedBotIds((prev) => (prev.includes(botId) ? prev.filter((x) => x !== botId) : [...prev, botId]))
  }

  const addQuickPlayer = (e) => {
    e.preventDefault()
    const trimmed = guestName.trim()
    if (!trimmed) return
    const existing = activeRoster.find((p) => p.name.trim().toLowerCase() === trimmed.toLowerCase())
    const person = existing || onAddToRoster?.(trimmed) || { id: `p_vf_${Date.now().toString(36)}`, name: trimmed }
    if (!selectedIds.includes(person.id)) setSelectedIds((prev) => [...prev, person.id])
    setGuestName('')
  }

  const buildSetupPlayers = () => {
    const humans = selectedIds
      .map((id) => activeRoster.find((p) => p.id === id))
      .filter(Boolean)
      .map((p) => ({ id: p.id, name: p.name, isBot: false }))

    if (mode === 'solo') {
      return [humans[0] || { id: 'p_solo', name: 'You', isBot: false }]
    }
    if (mode === 'live') {
      return humans.length ? humans : [{ id: `p_host_${Date.now().toString(36)}`, name: 'Host', isBot: false }]
    }
    if (mode === 'bots') {
      const bots = BOT_PROFILES.filter((b) => selectedBotIds.includes(b.id))
      const humanSeat = humans.length ? humans : [{ id: 'p_you', name: 'You', isBot: false }]
      const botSeats = bots.length ? bots : [BOT_PROFILES[1]]
      return [...humanSeat, ...botSeats]
    }
    return humans
  }

  const startVirtualMatch = () => {
    const players = buildSetupPlayers()
    if (!players.length) return
    if (mode === 'live' && onStartLive) {
      playSound('knock')
      buzz('tap')
      onStartLive(players, settings)
      return
    }
    clearTimers()
    playSound('knock')
    buzz('tap')
    setGame(createVirtualFarkleGame({ players, settings }))
    setTurn(createTurnState())
    setRolling(false)
    setMoment(null)
    setBotNote(null)
    setDismissVictory(false)
    setSavedId(null)
  }

  const currentPlayer = game ? game.players[game.currentPlayerIndex] : null
  const piggybackInfo = useMemo(() => getPiggybackEligibility(game), [game])

  const settleRoll = () => {
    if (rollSafetyRef.current) clearTimeout(rollSafetyRef.current)
    rollSafetyRef.current = null
    const nextTurn = pendingRollRef.current
    if (!nextTurn) {
      setRolling(false)
      return
    }
    pendingRollRef.current = null
    setRolling(false)
    if (nextTurn.phase === 'farkled') {
      setMoment({
        kind: 'farkle',
        label: 'Farkle!',
        sub: nextTurn.turnPoints ? `−${nextTurn.turnPoints.toLocaleString()} lost` : null,
        key: Date.now(),
      })
      playSound('womp')
      buzz('bust')
    }
  }

  const executeRoll = (baseTurn, currentGame) => {
    if (rollSafetyRef.current) clearTimeout(rollSafetyRef.current)
    const nextTurn = applyRollToTurn(baseTurn, currentGame.settings)
    pendingRollRef.current = nextTurn
    setRolling(true)
    setMoment(null)
    buzz('die')
    setTurn(nextTurn)
    // Fallback safety settle if 3D WebGL fell back to 2D
    rollSafetyRef.current = setTimeout(settleRoll, 980)
  }

  const handleKeepAndRoll = () => {
    if (!game) return
    const locked = lockSelectedDice(turn, game.settings)
    if (!locked.ok) return
    if (locked.hot) {
      setMoment({ kind: 'hot', label: 'Hot Dice!', sub: `${locked.turn.hotStreak}× · roll all six`, key: Date.now() })
      playSound('hot')
      buzz('hot')
    } else {
      playSound('ting')
      buzz('snap')
    }
    setTurn(locked.turn)
    executeRoll(locked.turn, game)
  }

  const finishTurn = ({ points, hotDice, farkled, diceRemaining = null, keptFaces = [], piggybackedFrom = null }) => {
    if (!game) return
    const nextGame = commitVirtualTurn(game, {
      points,
      hotDice,
      farkled,
      diceRemaining,
      keptFaces,
      piggybackedFrom,
    })
    setGame(nextGame)
    setTurn(createTurnState())
    setBotNote(null)
    if (nextGame.finished) {
      setMoment(null)
    }
  }

  const handlePiggybackRoll = () => {
    if (!game || rolling || turn.phase !== 'ready' || turn.rollNumber !== 0) return
    if (!piggybackInfo.eligible || !piggybackInfo.offer) return
    const piggyTurn = createPiggybackTurn(piggybackInfo.offer)
    playSound('ting')
    buzz('snap')
    executeRoll(piggyTurn, game)
  }

  const handleBank = () => {
    if (!game) return
    if (turn.piggyback && turn.rollNumber === 0) return
    let points = turn.turnPoints
    let hotDice = turn.hotStreak
    let diceRemaining = turn.diceAvailable
    let keptFaces = turn.keptGroups.at(-1)?.faces || []
    if (turn.phase === 'rolled' && turn.selected.length > 0) {
      const locked = lockSelectedDice(turn, game.settings)
      if (!locked.ok) return
      points = locked.turn.turnPoints
      hotDice = locked.turn.hotStreak
      diceRemaining = locked.turn.diceAvailable
      keptFaces = locked.turn.keptGroups.at(-1)?.faces || []
    }
    setMoment({ kind: 'bank', label: 'Banked', sub: `+${points.toLocaleString()}`, key: Date.now() })
    playSound('bank')
    buzz('crown')
    finishTurn({
      points,
      hotDice,
      farkled: false,
      diceRemaining,
      keptFaces,
      piggybackedFrom: turn.piggyback?.fromPlayerName || null,
    })
  }

  // Autonomous Bot Turn Choreography
  useEffect(() => {
    if (!game || game.finished || rolling) return
    const player = game.players[game.currentPlayerIndex]
    if (!player?.isBot) return

    if (turn.phase === 'ready') {
      if (turn.rollNumber === 0 && !turn.piggyback && piggybackInfo.eligible && piggybackInfo.offer) {
        const takePiggyback = chooseBotPiggyback(game)
        if (takePiggyback) {
          const offer = piggybackInfo.offer
          setBotNote(
            `${player.name} piggybacks on ${offer.playerName} (+${offer.points.toLocaleString()} · ${offer.diceRemaining} ${offer.diceRemaining === 1 ? 'die' : 'dice'})!`,
          )
          const t = schedule(() => {
            playSound('ting')
            const piggyTurn = createPiggybackTurn(offer)
            executeRoll(piggyTurn, game)
          }, 800)
          return () => clearTimeout(t)
        }
      }
      setBotNote(`${player.name} is rolling ${turn.diceAvailable} ${turn.diceAvailable === 1 ? 'die' : 'dice'}…`)
      const t = schedule(() => executeRoll(turn, game), 650)
      return () => clearTimeout(t)
    }

    if (turn.phase === 'farkled') {
      setBotNote(`${player.name} Farkled!`)
      const t = schedule(() => finishTurn({
        points: 0,
        hotDice: turn.hotStreak,
        farkled: true,
        piggybackedFrom: turn.piggyback?.fromPlayerName || null,
      }), 1150)
      return () => clearTimeout(t)
    }

    if (turn.phase === 'rolled') {
      const move = chooseBotMove(turn, game)
      if (move.action === 'farkle') {
        const t = schedule(() => finishTurn({
          points: 0,
          hotDice: turn.hotStreak,
          farkled: true,
          piggybackedFrom: turn.piggyback?.fromPlayerName || null,
        }), 900)
        return () => clearTimeout(t)
      }
      if (turn.selected.length === 0) {
        const evalRes = evaluateRollSelection(turn.rolled, move.selectIndices, game.settings)
        setBotNote(`${player.name} selects +${evalRes.selectedScore.toLocaleString()}…`)
        const t = schedule(() => {
          playSound('clack')
          setTurn((prev) => ({ ...prev, selected: move.selectIndices }))
        }, 650)
        return () => clearTimeout(t)
      }
      if (move.action === 'roll') {
        const locked = lockSelectedDice(turn, game.settings)
        if (!locked.ok) return undefined
        setBotNote(locked.hot
          ? `${player.name} got Hot Dice! Rolling all 6…`
          : `${player.name} pushes on with ${locked.turn.diceAvailable} ${locked.turn.diceAvailable === 1 ? 'die' : 'dice'}…`)
        const t = schedule(() => {
          if (locked.hot) {
            setMoment({ kind: 'hot', label: 'Hot Dice!', sub: `${player.name} · roll 6`, key: Date.now() })
            playSound('hot')
          } else {
            playSound('ting')
          }
          setTurn(locked.turn)
          executeRoll(locked.turn, game)
        }, 700)
        return () => clearTimeout(t)
      }
      const locked = lockSelectedDice(turn, game.settings)
      const bankTotal = locked.ok ? locked.turn.turnPoints : turn.turnPoints
      const bankHot = locked.ok ? locked.turn.hotStreak : turn.hotStreak
      const bankDiceRemaining = locked.ok ? locked.turn.diceAvailable : turn.diceAvailable
      const bankKeptFaces = locked.ok ? (locked.turn.keptGroups.at(-1)?.faces || []) : (turn.keptGroups.at(-1)?.faces || [])
      setBotNote(`${player.name} banks +${bankTotal.toLocaleString()}!`)
      const t = schedule(() => {
        playSound('bank')
        finishTurn({
          points: bankTotal,
          hotDice: bankHot,
          farkled: false,
          diceRemaining: bankDiceRemaining,
          keptFaces: bankKeptFaces,
          piggybackedFrom: turn.piggyback?.fromPlayerName || null,
        })
      }, 750)
      return () => clearTimeout(t)
    }
    return undefined
  }, [game, turn, rolling, piggybackInfo])

  // ---------- SETUP SCREEN ----------
  if (!game) {
    const setupPlayers = buildSetupPlayers()
    const canStart = mode === 'pass' ? setupPlayers.length >= 2 : setupPlayers.length >= 1

    return (
      <main className="vf-page view-page" data-game="farkle">
        <header className="view-head">
          <button type="button" className="icon-btn" onClick={onBack} aria-label="Back to home">
            <ArrowLeft size={20} aria-hidden="true" />
          </button>
          <span className="newgame-glyph" aria-hidden="true"><GameGlyph gameId="farkle" size={34} /></span>
          <div>
            <h1>Virtual Farkle</h1>
            <p className="view-sub">Roll real 3D physics dice on the felt — live across phones, pass &amp; play, solo, or vs. bots.</p>
          </div>
          <div className="head-actions">
            <button type="button" className="icon-btn" onClick={() => setShowRules(true)} aria-label="Rules">
              <CircleHelp size={19} aria-hidden="true" />
            </button>
          </div>
        </header>

        <section className="panel">
          <h2 className="section-title" style={{ marginTop: 0 }}>Game mode</h2>
          <div className="vf-setup-modes" role="radiogroup" aria-label="Virtual Farkle mode">
            {onStartLive && (
              <button
                type="button"
                role="radio"
                aria-checked={mode === 'live'}
                className={`vf-mode-card${mode === 'live' ? ' active' : ''}`}
                onClick={() => setMode('live')}
              >
                <strong><Radio size={15} aria-hidden="true" /> Live Table</strong>
                <span>Host a room — friends join &amp; roll on their own phones</span>
              </button>
            )}
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'pass'}
              className={`vf-mode-card${mode === 'pass' ? ' active' : ''}`}
              onClick={() => setMode('pass')}
            >
              <strong><Users size={15} aria-hidden="true" /> Pass &amp; Play</strong>
              <span>2–8 friends sharing one screen</span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'bots'}
              className={`vf-mode-card${mode === 'bots' ? ' active' : ''}`}
              onClick={() => setMode('bots')}
            >
              <strong><Sparkles size={15} aria-hidden="true" /> Vs. Bots</strong>
              <span>Play against smart AI opponents</span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'solo'}
              className={`vf-mode-card${mode === 'solo' ? ' active' : ''}`}
              onClick={() => setMode('solo')}
            >
              <strong><Dices size={15} aria-hidden="true" /> Solo</strong>
              <span>Beat 10,000 in fewest turns</span>
            </button>
          </div>

          <h2 className="section-title">
            {mode === 'live'
              ? 'Host & optional pre-seated players'
              : mode === 'solo'
                ? 'Your player'
                : mode === 'bots'
                  ? 'Human player(s)'
                  : 'Players'}
          </h2>
          {mode === 'live' && (
            <p className="hint" style={{ marginTop: -4, marginBottom: 8 }}>
              Pick yourself first (friends can scan the QR or enter the room code to sit down from their phones).
            </p>
          )}
          {crews.length > 0 && mode !== 'solo' && (
            <div className="crew-quickbar" aria-label="Saved crews" style={{ marginBottom: 10 }}>
              {crews.map((crew) => {
                const members = (crew.memberIds || []).filter((id) => activeRoster.some((p) => p.id === id))
                if (!members.length) return null
                return (
                  <button
                    key={crew.id}
                    type="button"
                    className="crew-pill"
                    onClick={() => {
                      buzz('snap')
                      setSelectedIds(members)
                    }}
                  >
                    <Users size={13} aria-hidden="true" />
                    <span>{crew.name}</span>
                    <small>{members.length}</small>
                  </button>
                )
              })}
            </div>
          )}
          {activeRoster.length > 0 && (
            <div className="roster" style={{ marginBottom: 10 }}>
              {activeRoster.slice(0, 14).map((person, index) => {
                const active = selectedIds.includes(person.id)
                return (
                  <button
                    key={person.id}
                    type="button"
                    className={`chip${active ? ' active' : ''}`}
                    onClick={() => {
                      if (mode === 'solo') setSelectedIds([person.id])
                      else toggleRosterPerson(person.id)
                    }}
                  >
                    <PlayerChip player={person} index={index} size="sm" />
                    {person.name}
                  </button>
                )
              })}
            </div>
          )}

          <form className="add-player" onSubmit={addQuickPlayer}>
            <input
              type="text"
              value={guestName}
              onChange={(e) => setGuestName(e.target.value)}
              placeholder="Add another player name…"
              maxLength={24}
            />
            <button type="submit" className="btn" disabled={!guestName.trim()}>Add</button>
          </form>

          {mode === 'bots' && (
            <>
              <h2 className="section-title">Bot opponents</h2>
              <div className="vf-bot-list">
                {BOT_PROFILES.map((bot) => {
                  const picked = selectedBotIds.includes(bot.id)
                  return (
                    <button
                      key={bot.id}
                      type="button"
                      className={`chip${picked ? ' active' : ''}`}
                      onClick={() => toggleBot(bot.id)}
                      title={bot.tagline}
                    >
                      <Sparkles size={14} aria-hidden="true" />
                      {bot.name} · {bot.personality}
                    </button>
                  )
                })}
              </div>
            </>
          )}

          {mode === 'pass' && setupPlayers.length < 2 && (
            <p className="warn">Select at least 2 players for Pass &amp; Play.</p>
          )}
        </section>

        <section className="panel">
          <button type="button" className="disclosure" onClick={() => setShowSettings((s) => !s)}>
            <span>House rules (Target {settings.target.toLocaleString()} · Open {settings.opening} · Piggyback {settings.piggyback ? 'on' : 'off'})</span>
            <span className="disclosure-arrow">{showSettings ? '▾' : '▸'}</span>
          </button>
          {showSettings && (
            <SettingsForm
              fields={VIRTUAL_SETTINGS_FIELDS}
              settings={settings}
              onChange={(key, value) => setSettings((prev) => ({ ...prev, [key]: value }))}
            />
          )}
        </section>

        <button
          type="button"
          className="btn primary big full"
          disabled={!canStart}
          onClick={startVirtualMatch}
        >
          {mode === 'live' ? (
            <><Radio size={18} aria-hidden="true" /> Host Live Virtual Farkle</>
          ) : (
            <><Play size={18} aria-hidden="true" /> Roll the dice · Start ({setupPlayers.length} {setupPlayers.length === 1 ? 'player' : 'players'})</>
          )}
        </button>

        {mode === 'live' && onJoinLive && (
          <button
            type="button"
            className="btn ghost big full"
            onClick={() => setJoinOpen(true)}
          >
            Join a friend’s room with code
          </button>
        )}

        {joinOpen && onJoinLive && (
          <JoinTableModal
            onClose={() => setJoinOpen(false)}
            onJoin={(code) => {
              setJoinOpen(false)
              onJoinLive(code)
            }}
          />
        )}

        {showRules && (
          <Modal title="Farkle rules" onClose={() => setShowRules(false)} wide>
            <farkleDef.Rules settings={settings} />
          </Modal>
        )}
      </main>
    )
  }

  // ---------- ACTIVE GAME TABLE ----------
  const sortedStandings = [...game.players]
    .map((p, index) => ({
      player: { id: p.id, name: p.name },
      index,
      total: p.total,
      note: p.onBoard ? (p.hotDice ? `${p.hotDice} hot dice` : null) : 'not on board',
      isBot: p.isBot,
    }))
    .sort((a, b) => b.total - a.total)

  let rank = 0
  let prevTotal = null
  sortedStandings.forEach((row, i) => {
    if (prevTotal === null || row.total !== prevTotal) rank = i + 1
    prevTotal = row.total
    row.rank = rank
  })

  const topScore = sortedStandings[0]?.total ?? 0
  const winners = sortedStandings.filter((r) => r.rank === 1)
  const winnerNames = winners.map((r) => r.player.name)
  const winnerLabel = winnerNames.length === 1
    ? `${winnerNames[0]} wins!`
    : `${winnerNames.slice(0, -1).join(', ')} and ${winnerNames.at(-1)} win!`

  const hasBots = game.players.some((p) => p.isBot)
  const canSaveToScorebook = Boolean(onSaveToScorebook) && game.finished && !hasBots && game.players.length >= 2 && !savedId

  const handleSaveToScorebook = () => {
    if (!canSaveToScorebook) return
    const record = toScorebookGame(game)
    onSaveToScorebook(record)
    setSavedId(record.id)
    playSound('ting')
    buzz('snap')
  }

  return (
    <main className="vf-page view-page" data-game="farkle">
      <header className="view-head">
        <button type="button" className="icon-btn" onClick={onBack} aria-label="Back to home">
          <ArrowLeft size={20} aria-hidden="true" />
        </button>
        <div>
          <h1><GameGlyph gameId="farkle" size={26} /> Virtual Farkle</h1>
          <p className="view-sub">
            Round {game.roundNumber} · first to {game.settings.target.toLocaleString()}
          </p>
        </div>
        <div className="head-actions">
          <button type="button" className="icon-btn" onClick={toggleMute} aria-label={muted ? 'Unmute sound' : 'Mute sound'}>
            {muted ? <VolumeX size={18} aria-hidden="true" /> : <Volume2 size={18} aria-hidden="true" />}
          </button>
          <button type="button" className="icon-btn" onClick={() => setShowRules(true)} aria-label="Rules">
            <CircleHelp size={18} aria-hidden="true" />
          </button>
          <button type="button" className="icon-btn" onClick={() => { clearTimers(); setGame(null) }} aria-label="New game setup">
            <RotateCcw size={18} aria-hidden="true" />
          </button>
        </div>
      </header>

      {game.finalRoundTriggeredBy && !game.finished && (
        <div className="vf-final-banner" role="status">
          <Trophy size={18} aria-hidden="true" />
          <span>
            Final Round! Beat {topScore.toLocaleString()} — {game.finalRoundRemaining}{' '}
            {game.finalRoundRemaining === 1 ? 'player' : 'players'} left.
          </span>
        </div>
      )}

      {/* Horizontal compact player strip */}
      <div className="vf-strip" aria-label="Player standings">
        {game.players.map((p, i) => {
          const isActive = !game.finished && i === game.currentPlayerIndex
          const isLeader = topScore > 0 && p.total === topScore
          const pct = Math.max(0, Math.min(100, Math.round((p.total / game.settings.target) * 100)))
          return (
            <div key={p.id} className={`vf-seat${isActive ? ' active' : ''}${isLeader ? ' leader' : ''}`}>
              <div className="vf-seat-head">
                <PlayerChip player={p} index={i} size="sm" />
                <span className="vf-seat-name">{p.name}</span>
                {isLeader && <Crown size={14} style={{ color: 'var(--brass)', flex: 'none' }} aria-hidden="true" />}
              </div>
              <div className="vf-seat-score">
                <Odometer value={p.total} />
                <span className="vf-seat-meta">
                  {!p.onBoard && game.settings.opening > 0 ? `need ${game.settings.opening}` : `${pct}%`}
                </span>
              </div>
              <div className="vf-seat-bar"><span style={{ width: `${pct}%` }} /></div>
            </div>
          )
        })}
      </div>

      {game.lastTurnSummary && (
        <div className="vf-last-turn">
          Last turn: <strong>{game.lastTurnSummary.playerName}</strong>{' '}
          {game.lastTurnSummary.piggybackedFrom ? `piggybacked on ${game.lastTurnSummary.piggybackedFrom} and ` : ''}
          {game.lastTurnSummary.farkled
            ? 'Farkled (0 pts)'
            : game.lastTurnSummary.stayedOffBoard
              ? `rolled ${game.lastTurnSummary.rawPoints.toLocaleString()} (below ${game.settings.opening} opening)`
              : `banked +${game.lastTurnSummary.banked.toLocaleString()}${game.lastTurnSummary.gotOnBoard ? ' · on the board!' : ''}`}
        </div>
      )}

      {!game.finished && currentPlayer && (
        <VirtualDiceTray
          settings={game.settings}
          playerName={currentPlayer.name}
          onBoard={currentPlayer.onBoard}
          isBot={currentPlayer.isBot}
          botActionNote={botNote}
          turn={turn}
          setTurn={setTurn}
          rolling={rolling}
          piggybackInfo={piggybackInfo}
          onPiggybackRoll={handlePiggybackRoll}
          onTriggerRoll={() => executeRoll(turn, game)}
          onKeepAndRoll={handleKeepAndRoll}
          onBank={handleBank}
          onContinueFarkle={() => finishTurn({
            points: 0,
            hotDice: turn.hotStreak,
            farkled: true,
            piggybackedFrom: turn.piggyback?.fromPlayerName || null,
          })}
          onRollSettled={settleRoll}
          moment={moment}
        />
      )}

      {game.finished && (
        <section className="panel" style={{ textAlign: 'center', display: 'grid', gap: 12 }}>
          <div className="winner-banner" style={{ marginBottom: 0 }}>
            <span className="trophy"><Trophy size={26} aria-hidden="true" /></span>
            <div style={{ textAlign: 'left' }}>
              <strong>{winnerLabel}</strong>
              <span>{topScore.toLocaleString()} points in {game.roundNumber} {game.roundNumber === 1 ? 'round' : 'rounds'}</span>
            </div>
          </div>
          <div className="data-actions">
            <button type="button" className="btn primary" onClick={startVirtualMatch}>
              <RotateCcw size={16} aria-hidden="true" /> Play again
            </button>
            {canSaveToScorebook && (
              <button type="button" className="btn brass" onClick={handleSaveToScorebook}>
                <Check size={16} aria-hidden="true" /> Save to Scorebook
              </button>
            )}
            {savedId && <span className="badge done" style={{ alignSelf: 'center', padding: '8px 14px' }}>Saved to Scorebook ✓</span>}
            <button type="button" className="btn ghost" onClick={() => setGame(null)}>
              Change players
            </button>
          </div>
        </section>
      )}

      {game.finished && !dismissVictory && (
        <VictoryStage
          game={toScorebookGame(game)}
          def={farkleDef}
          config={{ displayName: 'Virtual Farkle', betterIs: 'high', roundNoun: 'Turn' }}
          standings={sortedStandings}
          winners={winners}
          winnerLabel={winnerLabel}
          onRematch={startVirtualMatch}
          onClose={() => setDismissVictory(true)}
        />
      )}

      {showRules && (
        <Modal title="Farkle rules" onClose={() => setShowRules(false)} wide>
          <farkleDef.Rules settings={game.settings} />
        </Modal>
      )}
    </main>
  )
}
