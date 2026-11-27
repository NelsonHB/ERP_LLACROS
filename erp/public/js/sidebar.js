
'use strict'

window.EZCUDOIcons = Object.freeze({
  menu: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>',
  image: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>',
})

// ==========================================
// EZCUDO360 - SIDEBAR COLAPSABLE
// ==========================================

;(function () {

  const SIDEBAR_URL = '/components/sidebar.html'
  const STORAGE_KEY = 'ezcudo_sidebar_collapsed'
  const ACTION_ICONS = new Map([
    ['editar', 'M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L8 18l-4 1 1-4Z'],
    ['ver', 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Zm10-3a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z'],
    ['detalles', 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Zm10-3a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z'],
    ['ver detalle', 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Zm10-3a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z'],
    ['recibir', 'M20 7v10l-8 4-8-4V7l8-4 8 4Zm-8 14V11m8-4-8 4-8-4m12 7 2 2 4-4'],
    ['activar', 'M20 7v10l-8 4-8-4V7l8-4 8 4Zm-8 14V11m8-4-8 4-8-4m12 7 2 2 4-4'],
    ['reactivar', 'M20 7v10l-8 4-8-4V7l8-4 8 4Zm-8 14V11m8-4-8 4-8-4m12 7 2 2 4-4'],
    ['desactivar', 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM8 12h8'],
    ['desvincular', 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7'],
    ['anular', 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM8 12h8'],
    ['eliminar', 'M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6m4 4v6m6-6v6'],
  ])

  function decorateActionButton(button) {
    if (button.querySelector('.ui-action-icon')) return
    const label = button.textContent.trim().toLocaleLowerCase('es')
    const path = ACTION_ICONS.get(label)
    if (!path) return

    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    icon.setAttribute('class', 'ui-icon ui-action-icon')
    icon.setAttribute('viewBox', '0 0 24 24')
    icon.setAttribute('aria-hidden', 'true')
    const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    shape.setAttribute('d', path)
    icon.appendChild(shape)
    button.prepend(icon)
  }

  function scanActionButtons(root) {
    if (root instanceof Element && root.matches('button')) decorateActionButton(root)
    root.querySelectorAll?.('button').forEach(decorateActionButton)
  }

  scanActionButtons(document)
  new MutationObserver((records) => {
    for (const record of records) {
      record.addedNodes.forEach((node) => {
        if (node instanceof Element) scanActionButtons(node)
      })
    }
  }).observe(document.documentElement, { childList: true, subtree: true })

  // ========================================
  // GUARDAR ESTADO
  // ========================================

  function isSavedCollapsed() {
    try {
      return localStorage.getItem(STORAGE_KEY) === 'true'
    } catch {
      return false
    }
  }

  function saveCollapsed(value) {
    try {
      localStorage.setItem(STORAGE_KEY, String(value))
    } catch {
      // El menú seguirá funcionando.
    }
  }

  // ========================================
  // INICIALIZAR
  // ========================================

  async function initializeSidebar() {

    const container = document.getElementById(
      'sidebar-container'
    )

    if (!container) return

    if (container.dataset.ezSidebarInitialized === 'true') {
      return
    }

    container.dataset.ezSidebarInitialized = 'true'

    // Restaurar ancho desde el inicio
    container.classList.toggle(
      'ez-is-collapsed',
      isSavedCollapsed()
    )

    try {

      const response = await fetch(SIDEBAR_URL, {
        cache: 'no-cache'
      })

      if (!response.ok) {
        throw new Error(
          `No se pudo cargar el sidebar: ${response.status}`
        )
      }

      container.innerHTML = await response.text()

      setupCollapse(container)
      highlightCurrentPage(container)
      loadUserInformation(container)
      setupLogout(container)
      setupMobileMenu(container)

    } catch (error) {

      console.error('Error del sidebar:', error)

      container.textContent =
        'No se pudo cargar el menú lateral.'

    }
  }

  // ========================================
  // CONTRAER Y EXPANDIR
  // ========================================

  function setupCollapse(container) {

    const button = container.querySelector(
      '#ezSidebarToggle'
    )

    if (!button) return

    function updateState(collapsed) {

      container.classList.toggle(
        'ez-is-collapsed',
        collapsed
      )

      const label = collapsed
        ? 'Expandir menú'
        : 'Contraer menú'

      button.setAttribute('title', label)
      button.setAttribute('aria-label', label)

      button.setAttribute(
        'aria-expanded',
        String(!collapsed)
      )
    }

    // Estado inicial
    updateState(isSavedCollapsed())

    button.addEventListener('click', () => {

      const collapsed = !container.classList.contains(
        'ez-is-collapsed'
      )

      updateState(collapsed)
      saveCollapsed(collapsed)

    })
  }

  // ========================================
  // PÁGINA ACTIVA
  // ========================================

  function highlightCurrentPage(container) {

    const currentPage = (
      window.location.pathname.split('/').pop()
      || 'index.html'
    ).toLowerCase()

    // Utilizamos las clases originales
    const links = container.querySelectorAll(
      '.ez-nav-link'
    )

    links.forEach((link) => {

      const page = (
        link.dataset.page || ''
      ).toLowerCase()

      const active = page === currentPage

      link.classList.toggle('active', active)

      if (active) {
        link.setAttribute('aria-current', 'page')
      } else {
        link.removeAttribute('aria-current')
      }

    })
  }

  // ========================================
  // INFORMACIÓN DEL USUARIO
  // ========================================

  function loadUserInformation(container) {

    const nameElement = container.querySelector(
      '#ezUserName'
    )

    const avatarElement = container.querySelector(
      '#ezUserAvatar'
    )

    if (!nameElement || !avatarElement) return

    let userName = 'Usuario ERP'

    for (const key of ['erp_user', 'user']) {

      let stored

      try {
        stored = localStorage.getItem(key)
      } catch {
        continue
      }

      if (!stored) continue

      try {

        const user = JSON.parse(stored)

        const name =
          user?.fullName ||
          user?.full_name ||
          user?.name

        if (
          typeof name === 'string' &&
          name.trim()
        ) {
          userName = name.trim()
          break
        }

      } catch {
        // Ignorar información inválida
      }
    }

    nameElement.textContent = userName

    avatarElement.textContent =
      userName.charAt(0).toUpperCase()

    avatarElement.title = userName

  }

  // ========================================
  // CERRAR SESIÓN
  // ========================================

  function setupLogout(container) {

    const button = container.querySelector(
      '#ezLogoutBtn'
    )

    if (!button) return

    button.addEventListener('click', async () => {

      if (button.disabled) return

      if (!window.confirm(
        '¿Deseas cerrar sesión en EZCUDO360?'
      )) return

      button.disabled = true

      const label = button.querySelector(
        '.ez-logout-text'
      )

      if (label) {
        label.textContent = 'Cerrando...'
      }

      let token = null

      try {
        token = localStorage.getItem('erp_token')
      } catch {
        // Continuar
      }

      try {

        if (token) {

          const response = await fetch(
            '/api/v1/account/logout',
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${token}`,
                Accept: 'application/json'
              }
            }
          )

          if (!response.ok) {
            console.warn(
              'No se pudo revocar el token.'
            )
          }
        }

      } catch (error) {

        console.warn(
          'No se pudo conectar con el servidor:',
          error
        )

      } finally {

        try {

          localStorage.removeItem('erp_token')
          localStorage.removeItem('erp_user')
          localStorage.removeItem('user')

        } catch {
          // Continuar
        }

        window.location.href = '/index.html'
      }

    })
  }

  // ========================================
  // MENÚ MÓVIL
  // ========================================

  function setupMobileMenu(container) {

    const closeButton = container.querySelector(
      '#ezSidebarClose'
    )

    const trigger = document.createElement('button')

    trigger.type = 'button'
    trigger.className = 'ez-mobile-trigger'
    trigger.innerHTML = window.EZCUDOIcons.menu

    trigger.setAttribute(
      'aria-label',
      'Abrir menú principal'
    )

    trigger.setAttribute(
      'aria-expanded',
      'false'
    )

    document.body.appendChild(trigger)

    const overlay = document.createElement('div')

    overlay.className = 'ez-sidebar-overlay'

    document.body.appendChild(overlay)

    function openMenu() {

      container.classList.add('ez-sidebar-open')

      overlay.classList.add('is-visible')

      trigger.setAttribute(
        'aria-expanded',
        'true'
      )

      closeButton?.focus()

    }

    function closeMenu() {

      container.classList.remove('ez-sidebar-open')

      overlay.classList.remove('is-visible')

      trigger.setAttribute(
        'aria-expanded',
        'false'
      )

    }

    trigger.addEventListener('click', openMenu)

    closeButton?.addEventListener(
      'click',
      closeMenu
    )

    overlay.addEventListener('click', closeMenu)

    document.addEventListener('keydown', (event) => {

      if (event.key === 'Escape') {
        closeMenu()
      }

    })

    // Cerrar al seleccionar un módulo
    container.querySelectorAll('.ez-nav-link')
      .forEach((link) => {

        link.addEventListener(
          'click',
          closeMenu
        )

      })

    // Cerrar cuando la pantalla pasa a escritorio
    const media = window.matchMedia(
      '(min-width: 851px)'
    )

    media.addEventListener('change', (event) => {

      if (event.matches) {
        closeMenu()
      }

    })
  }

  // ========================================
  // CARGAR SIDEBAR
  // ========================================

  if (document.readyState === 'loading') {

    document.addEventListener(
      'DOMContentLoaded',
      initializeSidebar
    )

  } else {

    initializeSidebar()

  }

})()
