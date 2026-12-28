'use strict'

/* =========================================================
   EZCUDO360 · DASHBOARD
   Gestión de sesión y detalles de bienvenida.
   El menú lateral y su cierre de sesión se gestionan en sidebar.js.
   ========================================================= */

;(() => {
  const $ = (id) => document.getElementById(id)

  function readUser() {
    try {
      const raw = localStorage.getItem('erp_user')
      return raw ? JSON.parse(raw) : {}
    } catch (error) {
      console.warn('No se pudo leer la información del usuario.', error)
      return {}
    }
  }

  function clearSession() {
    try {
      localStorage.removeItem('erp_token')
      localStorage.removeItem('erp_user')
    } catch (error) {
      console.warn('No se pudo limpiar el almacenamiento local.', error)
    }
  }

  function showUser(user) {
    const fullName = String(
      user.fullName || user.full_name || user.name || 'Usuario'
    ).trim()

    const email = String(user.email || 'Sesión activa').trim()
    const firstName = fullName.split(/\s+/)[0] || 'bienvenido'
    const initial = fullName.charAt(0).toLocaleUpperCase('es') || 'U'

    if ($('user-name')) $('user-name').textContent = fullName
    if ($('user-email')) $('user-email').textContent = email
    if ($('welcome-name')) $('welcome-name').textContent = firstName
    if ($('dashboard-avatar')) $('dashboard-avatar').textContent = initial
  }

  function showDate() {
    const dateElement = $('dashboard-date')
    if (!dateElement) return

    dateElement.textContent = new Intl.DateTimeFormat('es-PE', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(new Date())
  }

  async function validateSession(token) {
    try {
      const response = await fetch('/api/v1/account/profile', {
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
        },
      })

      if (response.status === 401) {
        clearSession()
        window.location.replace('/index.html')
        return false
      }

      if (!response.ok) {
        console.warn(`No se pudo validar la sesión. HTTP ${response.status}`)
      }

      return true
    } catch (error) {
      // No cerramos la sesión por una interrupción temporal de red.
      console.warn('No se pudo verificar la sesión con el servidor.', error)
      return true
    }
  }

  async function logout(token) {
    const button = $('logout-btn')
    if (button) button.disabled = true

    try {
      await fetch('/api/v1/account/logout', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
        },
      })
    } catch (error) {
      console.warn('No se pudo contactar al servidor para cerrar sesión.', error)
    } finally {
      clearSession()
      window.location.replace('/index.html')
    }
  }

  function initialize() {
    let token = null

    try {
      token = localStorage.getItem('erp_token')
    } catch (error) {
      console.warn('No se pudo acceder a la sesión.', error)
    }

    if (!token) {
      window.location.replace('/index.html')
      return
    }

    showUser(readUser())
    showDate()
    validateSession(token)

    const logoutButton = $('logout-btn')
    logoutButton?.addEventListener('click', () => logout(token))
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initialize, { once: true })
  } else {
    initialize()
  }
})()
