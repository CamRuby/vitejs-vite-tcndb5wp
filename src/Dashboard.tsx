import { useState, useEffect } from 'react'
import { supabase } from './supabase'
import Inicio from './pages/Inicio'
import Clientes from './pages/Clientes'
import Profesores from './pages/Profesores'
import Horarios from './pages/Horarios'
import Reportes from './pages/Reportes'
import Importar from './pages/Importar'
import Auditoria from './pages/Auditoria'
import WhatsApp from './pages/WhatsApp'

const MENU = [
  { id: 'inicio',     label: 'Inicio',     icon: '⊞' },
  { id: 'clientes',   label: 'Clientes',   icon: '👥' },
  { id: 'profesores', label: 'Profesores', icon: '🎓' },
  { id: 'horarios',   label: 'Horarios',   icon: '📅' },
  { id: 'reportes',   label: 'Reportes',   icon: '📊' },
  { id: 'importar',   label: 'Importar',   icon: '📥' },
  { id: 'auditoria',  label: 'Auditoría',  icon: '🔍' },
  { id: 'whatsapp',   label: 'WhatsApp',   icon: '💬', soloAdmin: true },
]

export default function Dashboard({ usuario, rol }: { usuario: any; rol?: string | null }) {
  const [seccion, setSeccion]             = useState(() => sessionStorage.getItem('seccion') || 'inicio')
  const [inicioKey, setInicioKey]         = useState(0)
  const [clientesKey, setClientesKey]     = useState(0)
  const [profesoresKey, setProfesoresKey] = useState(0)
  const [noLeidas, setNoLeidas]           = useState(0)
  const [verNotif, setVerNotif]           = useState(false)
  const [notificaciones, setNotificaciones] = useState<any[]>([])
  const [verMenu, setVerMenu]             = useState(false)
  const [menuAbierto, setMenuAbierto]     = useState(false)

  // Detectar si es móvil
  const [esMobil, setEsMobil] = useState(() => window.innerWidth < 768)
  useEffect(() => {
    const handler = () => setEsMobil(window.innerWidth < 768)
    window.addEventListener('resize', handler)
    return () => window.removeEventListener('resize', handler)
  }, [])

  useEffect(() => { cargarNoLeidas() }, [seccion])

  async function cargarNoLeidas() {
    const { count } = await supabase
      .from('notificaciones').select('*', { count: 'exact', head: true })
      .eq('leida', false)
    setNoLeidas(count || 0)
  }

  async function abrirNotificaciones() {
    setVerNotif(true)
    const { data } = await supabase
      .from('notificaciones').select('*')
      .order('created_at', { ascending: false }).limit(30)
    setNotificaciones(data || [])
  }

  async function marcarTodasLeidas() {
    await supabase.from('notificaciones').update({ leida: true }).eq('leida', false)
    setNotificaciones(prev => prev.map(n => ({ ...n, leida: true })))
    setNoLeidas(0)
  }

  async function marcarLeida(id: string) {
    await supabase.from('notificaciones').update({ leida: true }).eq('id', id)
    setNotificaciones(prev => prev.map(n => n.id === id ? { ...n, leida: true } : n))
    setNoLeidas(prev => Math.max(0, prev - 1))
  }

  function navegar(id: string) {
    setSeccion(id)
    sessionStorage.setItem('seccion', id)
    if (id === 'inicio')     setInicioKey(k => k + 1)
    if (id === 'clientes')   setClientesKey(k => k + 1)
    if (id === 'profesores') setProfesoresKey(k => k + 1)
    setVerNotif(false)
    setMenuAbierto(false) // cerrar menú al navegar en móvil
  }

  function tiempoRelativo(fecha: string) {
    const diff = Math.floor((Date.now() - new Date(fecha).getTime()) / 1000)
    if (diff < 60)    return 'ahora'
    if (diff < 3600)  return `${Math.floor(diff/60)} min`
    if (diff < 86400) return `${Math.floor(diff/3600)} h`
    return `${Math.floor(diff/86400)} d`
  }

  function iconoTipo(tipo: string) {
    if (tipo === 'cancelacion_tardia')   return { emoji: '⏰', color: '#dc2626', bg: '#fef2f2' }
    if (tipo === 'cancelacion_a_tiempo') return { emoji: '✓',  color: '#166534', bg: '#f0fdf4' }
    if (tipo === 'inasistencia')         return { emoji: '⚠️', color: '#c2410c', bg: '#fff7ed' }
    return { emoji: '📌', color: '#1d4ed8', bg: '#eff6ff' }
  }

  const menuLateral = (
    <div style={{
      width: esMobil ? '100%' : '200px',
      flexShrink: 0,
      background: '#1e293b',
      color: 'white',
      display: 'flex',
      flexDirection: 'column',
      padding: '24px 0',
      ...(esMobil ? {
        position: 'fixed', top: 0, left: 0, bottom: 0, zIndex: 300,
        width: '240px',
        transform: menuAbierto ? 'translateX(0)' : 'translateX(-100%)',
        transition: 'transform 0.25s ease',
        boxShadow: menuAbierto ? '4px 0 24px rgba(0,0,0,0.3)' : 'none',
      } : {})
    }}>
      <div style={{ padding: '0 24px 24px', borderBottom: '1px solid #334155' }}>
        <img src="/Logo_RubySalamanca.png" alt="Ruby Salamanca"
          onClick={() => { window.location.href = '/profesor' }}
          style={{ width: '100%', maxWidth: '152px', display: 'block', marginBottom: '8px', cursor: 'pointer' }} />
      </div>
      <nav style={{ flex: 1, padding: '16px 0', overflowY: 'auto' }}>
        {MENU.filter(item => !item.soloAdmin || rol === 'admin' || rol === 'superadmin').map(item => (
          <button key={item.id} onClick={() => navegar(item.id)}
            style={{
              display: 'flex', alignItems: 'center', gap: '10px', width: '100%',
              padding: '12px 24px', textAlign: 'left',
              background: seccion === item.id ? '#2563eb' : 'transparent',
              color: 'white', border: 'none', cursor: 'pointer', fontSize: '15px',
              borderLeft: seccion === item.id ? '3px solid #60a5fa' : '3px solid transparent'
            }}>
            <span style={{ fontSize: '16px' }}>{item.icon}</span>
            {item.label}
          </button>
        ))}
      </nav>

      {/* Footer: avatar + campana */}
      <div style={{ padding: '16px 24px', borderTop: '1px solid #334155', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ position: 'relative' }}>
          <button onClick={() => setVerMenu(v => !v)}
            style={{ display: 'flex', alignItems: 'center', gap: '8px', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}>
            <div style={{ width: '32px', height: '32px', borderRadius: '50%', background: '#334155', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '13px', fontWeight: '600', color: '#94a3b8' }}>
              {(usuario.email || 'A').charAt(0).toUpperCase()}
            </div>
            <span style={{ fontSize: '12px', color: '#94a3b8', maxWidth: '90px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {usuario.email?.split('@')[0]}
            </span>
          </button>
          {verMenu && (
            <div style={{ position: 'absolute', bottom: '40px', left: 0, background: 'white', borderRadius: '8px', boxShadow: '0 4px 16px rgba(0,0,0,0.15)', overflow: 'hidden', minWidth: '160px', zIndex: 400 }}>
              <div style={{ padding: '10px 14px', borderBottom: '1px solid #f1f5f9' }}>
                <p style={{ margin: 0, fontSize: '12px', color: '#666' }}>{usuario.email}</p>
              </div>
              <button onClick={() => supabase.auth.signOut()}
                style={{ display: 'block', width: '100%', padding: '10px 14px', textAlign: 'left', background: 'none', border: 'none', cursor: 'pointer', fontSize: '14px', color: '#dc2626' }}>
                Cerrar sesión
              </button>
            </div>
          )}
        </div>
        <button onClick={abrirNotificaciones}
          style={{ position: 'relative', background: 'none', border: 'none', cursor: 'pointer', padding: '4px' }}>
          <span style={{ fontSize: '20px' }}>🔔</span>
          {noLeidas > 0 && (
            <span style={{ position: 'absolute', top: '-2px', right: '-2px', background: '#ef4444', color: 'white', fontSize: '10px', fontWeight: '700', width: '17px', height: '17px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', border: '2px solid #1e293b' }}>
              {noLeidas > 9 ? '9+' : noLeidas}
            </span>
          )}
        </button>
      </div>
    </div>
  )

  return (
    <div style={{ display: 'flex', height: 'var(--app-height, 100vh)', fontFamily: 'sans-serif', overflow: 'hidden' }}>

      {/* Menú lateral — desktop: siempre visible, móvil: drawer */}
      {!esMobil && menuLateral}
      {esMobil && menuLateral}

      {/* Overlay oscuro al abrir menú en móvil */}
      {esMobil && menuAbierto && (
        <div onClick={() => setMenuAbierto(false)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 299 }} />
      )}

      {/* Contenido principal */}
      <div style={{ flex: 1, minWidth: 0, background: '#f8fafc', overflowY: 'auto', overflowX: 'hidden', position: 'relative', display: 'flex', flexDirection: 'column' }}>

        {/* Barra superior móvil */}
        {esMobil && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', background: '#1e293b', flexShrink: 0, position: 'sticky', top: 0, zIndex: 200 }}>
            <button onClick={() => setMenuAbierto(v => !v)}
              style={{ background: 'none', border: 'none', cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: '5px', padding: '4px' }}>
              <span style={{ display: 'block', width: '22px', height: '2px', background: 'white', borderRadius: '2px' }} />
              <span style={{ display: 'block', width: '22px', height: '2px', background: 'white', borderRadius: '2px' }} />
              <span style={{ display: 'block', width: '22px', height: '2px', background: 'white', borderRadius: '2px' }} />
            </button>
            <img src="/Logo_RubySalamanca.png" alt="Ruby Salamanca"
              onClick={() => { window.location.href = '/profesor' }}
              style={{ height: '28px', objectFit: 'contain', filter: 'brightness(0) invert(1)', opacity: 0.9, cursor: 'pointer' }} />
            <button onClick={abrirNotificaciones}
              style={{ position: 'relative', background: 'none', border: 'none', cursor: 'pointer', padding: '4px' }}>
              <span style={{ fontSize: '20px' }}>🔔</span>
              {noLeidas > 0 && (
                <span style={{ position: 'absolute', top: '-2px', right: '-2px', background: '#ef4444', color: 'white', fontSize: '10px', fontWeight: '700', width: '17px', height: '17px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', border: '2px solid #1e293b' }}>
                  {noLeidas > 9 ? '9+' : noLeidas}
                </span>
              )}
            </button>
          </div>
        )}

        {/* Área de cada módulo: ocupa lo que queda debajo de la barra superior (celular) */}
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', paddingBottom: esMobil ? 'env(safe-area-inset-bottom, 0px)' : 0 }}>
          {seccion === 'inicio'     && <Inicio key={inicioKey} onNavegar={navegar} onNuevaNotificacion={cargarNoLeidas} />}
          {seccion === 'clientes'   && <Clientes key={clientesKey} />}
          {seccion === 'profesores' && <Profesores key={profesoresKey} />}
          {seccion === 'horarios'   && <Horarios />}
          {seccion === 'reportes'   && <Reportes rol={rol ?? undefined} />}
          {seccion === 'importar'   && <Importar />}
          {seccion === 'auditoria'  && <Auditoria />}
          {seccion === 'whatsapp' && (rol === 'admin' || rol === 'superadmin') && <WhatsApp />}
        </div>
      </div>

      {/* Panel de notificaciones */}
      {verNotif && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 500 }} onClick={() => setVerNotif(false)}>
          <div onClick={e => e.stopPropagation()}
            style={{
              position: 'absolute',
              bottom: esMobil ? 0 : '72px',
              left: esMobil ? 0 : '24px',
              right: esMobil ? 0 : 'auto',
              width: esMobil ? '100%' : '380px',
              background: 'white',
              borderRadius: esMobil ? '20px 20px 0 0' : '16px',
              boxShadow: '0 8px 32px rgba(0,0,0,0.15)',
              overflow: 'hidden',
              maxHeight: '70vh',
              display: 'flex',
              flexDirection: 'column'
            }}>
            <div style={{ padding: '16px 20px', borderBottom: '1px solid #f1f5f9', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexShrink: 0 }}>
              <div>
                <p style={{ margin: 0, fontSize: '16px', fontWeight: '600', color: '#1a1a1a' }}>Novedades</p>
                {noLeidas > 0 && <p style={{ margin: '2px 0 0', fontSize: '12px', color: '#666' }}>{noLeidas} sin leer</p>}
              </div>
              {noLeidas > 0 && (
                <button onClick={marcarTodasLeidas}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '12px', color: '#1a8a8a', fontWeight: '500' }}>
                  Marcar todas como leídas
                </button>
              )}
            </div>
            <div style={{ overflowY: 'auto', flex: 1 }}>
              {notificaciones.length === 0 && (
                <p style={{ textAlign: 'center', color: '#aaa', padding: '32px 20px', fontSize: '14px' }}>Sin novedades</p>
              )}
              {notificaciones.map(n => {
                const { emoji, bg } = iconoTipo(n.tipo)
                return (
                  <div key={n.id} onClick={() => !n.leida && marcarLeida(n.id)}
                    style={{ padding: '14px 20px', borderBottom: '1px solid #f8fafc', background: n.leida ? 'white' : '#eff6ff', display: 'flex', gap: '12px', alignItems: 'flex-start', cursor: n.leida ? 'default' : 'pointer' }}>
                    <div style={{ width: '36px', height: '36px', borderRadius: '50%', background: bg, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '16px', flexShrink: 0 }}>
                      {emoji}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <p style={{ margin: '0 0 2px', fontSize: '13px', fontWeight: n.leida ? '400' : '600', color: '#1a1a1a' }}>{n.mensaje}</p>
                      {n.detalle && <p style={{ margin: '0', fontSize: '12px', color: '#666' }}>{n.detalle}</p>}
                    </div>
                    <span style={{ fontSize: '11px', color: '#aaa', whiteSpace: 'nowrap', marginTop: '2px' }}>{tiempoRelativo(n.created_at)}</span>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}

      {verMenu && <div style={{ position: 'fixed', inset: 0, zIndex: 50 }} onClick={() => setVerMenu(false)} />}
    </div>
  )
}
