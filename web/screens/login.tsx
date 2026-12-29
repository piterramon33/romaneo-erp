import { useState } from 'react'
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from '../../shared/demo.ts'
import { ROLES } from '../../shared/permissions.ts'
import { post, useAction } from '../api.ts'
import type { User } from '../types.ts'
import { Button, Field, Problem } from '../ui.tsx'

export function Login({ onLogin }: { onLogin: (user: User) => void }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const { run, busy, error } = useAction()
  const enter = async (name: string, secret: string) => {
    const user = await run(() => post<User>('/login', { username: name, password: secret }))
    if (user) onLogin(user)
  }
  return (
    <div className="login">
      <div className="login-mark">
        <p>Del ingreso de la media res al ticket del mostrador, con cada lote identificado.</p>
        <div className="seal" role="img" aria-label="Sello de Romaneo, Frigorífico Las Acacias"><strong>Romaneo</strong><span>Frigorífico Las Acacias</span></div>
        <small>Demostración de portfolio. La empresa, las personas y los datos son ficticios, y los límites sanitarios son ilustrativos.</small>
      </div>
      <main className="login-form">
        <h1>Entrá como…</h1>
        <p className="muted">Cada puesto ve lo que necesita para su trabajo. Elegí uno para recorrer la planta.</p>
        {error && <Problem>{error}</Problem>}
        <ul className="accounts">
          {DEMO_ACCOUNTS.map((account) => (
            <li key={account.username}>
              <button type="button" disabled={busy} onClick={() => enter(account.username, DEMO_PASSWORD)}>
                <strong>{ROLES[account.role]}</strong><span>{account.does}</span>
              </button>
            </li>
          ))}
        </ul>
        <details>
          <summary>Ingresar con usuario y contraseña</summary>
          <form onSubmit={(e) => { e.preventDefault(); void enter(username, password) }}>
            <Field label="Usuario"><input value={username} autoComplete="username" required onChange={(e) => setUsername(e.target.value)} /></Field>
            <Field label="Contraseña"><input type="password" value={password} autoComplete="current-password" required onChange={(e) => setPassword(e.target.value)} /></Field>
            <Button type="submit" kind="primary" disabled={busy}>Ingresar</Button>
          </form>
        </details>
      </main>
    </div>
  )
}
