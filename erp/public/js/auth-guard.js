'use strict';

;(() => {

  const LOGIN_URL = '/index.html'
  const PROFILE_URL = '/api/v1/account/profile'
  const TOKEN_KEY = 'erp_token'
  const CHECK_INTERVAL = 60000

  let checking = null
  let lastCheck = 0
  let shield = null

  // ====================================================
  // UTILIDADES
  // ====================================================

  function getToken() {
    try {
      return localStorage.getItem(TOKEN_KEY)
    } catch {
      return null
    }
  }

  function clearSession() {
    try {
      localStorage.removeItem('erp_token')
      localStorage.removeItem('erp_user')
      localStorage.removeItem('user')
    } catch (error) {
      console.error(error)
    }
  }

  function redirectLogin() {
    clearSession()
    window.location.replace(LOGIN_URL)
  }

  // ====================================================
  // BLOQUEAR CONTENIDO PRIVADO
  // ====================================================

  function createShield() {

    if (shield) return

    shield = document.createElement('div')

    shield.id = 'auth-guard-shield'

    shield.style.cssText = `
      position: fixed;
      inset: 0;
      z-index: 2147483647;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      background: #f5f7fb;
      font-family: Inter, Arial, sans-serif;
    `

    shield.innerHTML = `
      <div style="
        width:100%;
        max-width:360px;
        padding:32px;
        text-align:center;
        background:white;
        border:1px solid #e2e8f0;
        border-radius:16px;
        box-shadow:0 15px 40px #0f172a12;
      ">
        <div class="auth-spinner" style="
          width:38px;
          height:38px;
          margin:0 auto 20px;
          border:4px solid #dbeafe;
          border-top-color:#2563eb;
          border-radius:50%;
          animation:authSpin .8s linear infinite;
        "></div>

        <h2 id="auth-title" style="
          margin:0 0 8px;
          color:#172033;
          font-size:17px;
        ">
          Verificando sesión
        </h2>

        <p id="auth-message" style="
          margin:0;
          color:#64748b;
          font-size:13px;
          line-height:1.6;
        ">
          Comprobando tu acceso a EZCUDO360...
        </p>

        <button id="auth-retry" style="
          display:none;
          width:100%;
          margin-top:20px;
          padding:12px;
          border:0;
          border-radius:8px;
          background:#2563eb;
          color:white;
          font-weight:700;
          cursor:pointer;
        ">
          Reintentar
        </button>
      </div>
    `

    const style = document.createElement('style')

    style.textContent = `
      @keyframes authSpin {
        to { transform: rotate(360deg); }
      }
    `

    document.head.appendChild(style)
    document.body.appendChild(shield)

    shield.querySelector('#auth-retry')
      .addEventListener('click', verifySession)
  }

  function lockPage() {
    createShield()
  }

  function unlockPage() {

    if (shield) {
      shield.remove()
      shield = null
    }
  }

  function showConnectionError() {

    createShield()

    shield.querySelector('.auth-spinner')
      .style.display = 'none'

    shield.querySelector('#auth-title')
      .textContent = 'No se pudo verificar tu sesión'

    shield.querySelector('#auth-message')
      .textContent =
        'Comprueba tu conexión con el servidor e inténtalo nuevamente.'

    shield.querySelector('#auth-retry')
      .style.display = 'block'
  }

  // ====================================================
  // VALIDAR SESIÓN EN EL BACKEND
  // ====================================================

  function verifySession() {

    if (checking) {
      return checking
    }

    lockPage()

    checking = (async () => {

      const token = getToken()

      if (!token) {
        redirectLogin()
        return false
      }

      const controller = new AbortController()

      const timeout = setTimeout(
        () => controller.abort(),
        10000
      )

      try {

        const response = await fetch(PROFILE_URL, {
          method: 'GET',
          cache: 'no-store',
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${token}`
          },
          signal: controller.signal
        })

        if (response.status === 401 ||
            response.status === 403) {
          redirectLogin()
          return false
        }

        if (!response.ok) {
          throw new Error(
            `Error de autenticación: ${response.status}`
          )
        }

        if (getToken() !== token) {
          redirectLogin()
          return false
        }

        lastCheck = Date.now()

        unlockPage()

        console.log(
          '[EZCUDO360] Sesión verificada correctamente.'
        )

        return true

      } catch (error) {

        console.error(
          '[EZCUDO360] No se pudo verificar la sesión:',
          error
        )

        showConnectionError()

        return false

      } finally {

        clearTimeout(timeout)

      }

    })().finally(() => {
      checking = null
    })

    return checking
  }

  // ====================================================
  // AL RESTAURAR LA PÁGINA CON ATRÁS / ADELANTE
  // ====================================================

  window.addEventListener('pagehide', () => {
    lockPage()
  })

  window.addEventListener('pageshow', (event) => {

    if (event.persisted) {

      console.log(
        '[EZCUDO360] Página restaurada desde historial.'
      )

      verifySession()
    }

  })

  // ====================================================
  // CIERRE DE SESIÓN EN OTRA PESTAÑA
  // ====================================================

  window.addEventListener('storage', (event) => {

    if (
      event.key === TOKEN_KEY &&
      !event.newValue
    ) {
      redirectLogin()
    }

  })

  // ====================================================
  // REGRESAR A LA PESTAÑA
  // ====================================================

  document.addEventListener(
    'visibilitychange',
    () => {

      if (
        document.visibilityState === 'visible' &&
        Date.now() - lastCheck >= CHECK_INTERVAL
      ) {
        verifySession()
      }

    }
  )

  // ====================================================
  // COMPROBACIÓN PERIÓDICA
  // ====================================================

  setInterval(() => {

    if (
      document.visibilityState === 'visible' &&
      Date.now() - lastCheck >= CHECK_INTERVAL
    ) {
      verifySession()
    }

  }, CHECK_INTERVAL)

  // ====================================================
  // INICIAR PROTECCIÓN
  // ====================================================

  verifySession()

})()