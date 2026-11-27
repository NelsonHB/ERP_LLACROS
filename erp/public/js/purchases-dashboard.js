(() => {
  'use strict'

  const API = '/api/v1/purchases/dashboard'
  const $ = (id) => document.getElementById(id)
  const money = new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN' })

  function safe(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char])
  }

  function formatMoney(value) {
    const number = Number(value)
    return money.format(Number.isFinite(number) ? number : 0)
  }

  function formatDate(value) {
    const date = new Date(value)
    return Number.isNaN(date.getTime())
      ? '—'
      : date.toLocaleDateString('es-PE', { day: '2-digit', month: 'short', year: 'numeric' })
  }

  function statusLabel(status) {
    return ({ BORRADOR: 'Pendiente', RECIBIDA: 'Recibida', ANULADA: 'Anulada' })[status] || status || 'Sin estado'
  }

  async function requestDashboard() {
    const token = localStorage.getItem('erp_token')
    if (!token) throw new Error('No hay una sesión activa. Inicia sesión para consultar el dashboard.')

    const response = await fetch(API, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
      cache: 'no-store'
    })
    const result = await response.json().catch(() => ({}))
    if (response.status === 401) throw new Error('Tu sesión venció. Inicia sesión nuevamente.')
    if (!response.ok || result.success === false || !result.data) {
      throw new Error(result.message || `No se pudo cargar el dashboard (HTTP ${response.status}).`)
    }
    return result.data
  }

  function renderMetrics(metrics) {
    $('metricTotal').textContent = Number(metrics.totalPurchases || 0).toLocaleString('es-PE')
    $('metricPending').textContent = Number(metrics.pendingPurchases || 0).toLocaleString('es-PE')
    $('metricReceived').textContent = Number(metrics.receivedPurchases || 0).toLocaleString('es-PE')
    $('metricSuppliers').textContent = Number(metrics.registeredSuppliers || 0).toLocaleString('es-PE')
    $('metricAmount').textContent = formatMoney(metrics.receivedAmount)
  }

  function renderMonthly(rows) {
    const chart = $('monthlyChart')
    if (!Array.isArray(rows) || !rows.length) {
      chart.innerHTML = '<p class="pd-empty">Aún no hay datos mensuales disponibles.</p>'
      return
    }
    const max = Math.max(0, ...rows.map((row) => Number(row.count) || 0))
    chart.innerHTML = `<div class="pd-bars">${rows.map((row) => {
      const count = Number(row.count) || 0
      const height = max ? Math.round(count / max * 100) : 0
      const monthDate = new Date(`${row.month}-01T12:00:00`)
      const month = Number.isNaN(monthDate.getTime())
        ? row.month
        : monthDate.toLocaleDateString('es-PE', { month: 'short' }).replace('.', '')
      return `<div class="pd-bar-column" title="${safe(month)}: ${count} órdenes">
        <div class="pd-bar-track"><span class="pd-bar" style="height:${height}%"></span></div>
        <strong>${count}</strong><span class="pd-bar-label">${safe(month)}</span>
      </div>`
    }).join('')}</div>`
  }

  function renderStatuses(rows) {
    const container = $('statusChart')
    if (!Array.isArray(rows) || !rows.length) {
      container.innerHTML = '<p class="pd-empty">Aún no hay órdenes registradas.</p>'
      return
    }
    const total = rows.reduce((sum, row) => sum + (Number(row.count) || 0), 0)
    if (!total) {
      container.innerHTML = '<p class="pd-empty">Aún no hay órdenes registradas.</p>'
      return
    }
    const ordered = ['BORRADOR', 'RECIBIDA', 'ANULADA']
    const sorted = [...rows].sort((a, b) => {
      const indexA = ordered.indexOf(a.status)
      const indexB = ordered.indexOf(b.status)
      return (indexA < 0 ? ordered.length : indexA) - (indexB < 0 ? ordered.length : indexB)
    })
    container.innerHTML = sorted.map((row) => {
      const count = Number(row.count) || 0
      const percent = Math.round(count / total * 100)
      return `<div class="pd-status-row">
        <div class="pd-status-label"><span class="pd-status-dot pd-status-${safe(row.status)}"></span><span>${safe(statusLabel(row.status))}</span><strong>${count}</strong></div>
        <div class="pd-status-track"><span class="pd-status-fill pd-status-${safe(row.status)}" style="width:${percent}%"></span></div>
      </div>`
    }).join('') + `<p class="pd-status-total">${total.toLocaleString('es-PE')} órdenes registradas</p>`
  }

  function renderRecent(rows) {
    const tbody = $('recentPurchases')
    if (!Array.isArray(rows) || !rows.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="pd-empty">Todavía no hay órdenes de compra.</td></tr>'
      return
    }
    tbody.innerHTML = rows.map((row) => `<tr>
      <td><strong>${safe(row.purchaseNumber)}</strong></td>
      <td>${safe(formatDate(row.purchaseDate))}</td>
      <td>${safe(row.supplierName)}</td>
      <td><span class="pd-badge pd-badge-${safe(row.status)}">${safe(statusLabel(row.status))}</span></td>
      <td class="pd-number">${safe(formatMoney(row.total))}</td>
    </tr>`).join('')
  }

  function renderReorders(rows) {
    const tbody = $('reorderSuggestions')
    if (!Array.isArray(rows) || !rows.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="pd-empty">No hay productos activos por debajo de su stock mínimo.</td></tr>'
      return
    }
    tbody.innerHTML = rows.map((row) => `<tr>
      <td><strong>${safe(row.name)}</strong><small class="pd-product-code">${safe(row.code)}</small></td>
      <td>${Number(row.stock).toLocaleString('es-PE')}</td>
      <td>${Number(row.minimumStock).toLocaleString('es-PE')}</td>
      <td><span class="pd-reorder-quantity">${Number(row.suggestedQuantity).toLocaleString('es-PE')}</span></td>
      <td>${row.supplierName ? safe(row.supplierName) : '<span class="pd-muted">Sin proveedor activo asociado</span>'}</td>
      <td class="pd-number">${row.referenceCost == null ? '—' : safe(formatMoney(row.referenceCost))}</td>
    </tr>`).join('')
  }

  async function load() {
    const button = $('refreshDashboard')
    const error = $('dashboardError')
    button.disabled = true
    button.textContent = 'Actualizando…'
    error.hidden = true
    try {
      const data = await requestDashboard()
      renderMetrics(data.metrics || {})
      renderMonthly(data.monthlyPurchases || [])
      renderStatuses(data.statusDistribution || [])
      renderRecent(data.recentPurchases || [])
      renderReorders(data.reorderSuggestions || [])
    } catch (cause) {
      error.textContent = cause instanceof Error ? cause.message : 'No se pudo cargar el dashboard.'
      error.hidden = false
      $('monthlyChart').innerHTML = '<p class="pd-empty">No fue posible cargar la evolución.</p>'
      $('statusChart').innerHTML = '<p class="pd-empty">No fue posible cargar la distribución.</p>'
      $('recentPurchases').innerHTML = '<tr><td colspan="5" class="pd-empty">No fue posible cargar la actividad reciente.</td></tr>'
      $('reorderSuggestions').innerHTML = '<tr><td colspan="6" class="pd-empty">No fue posible cargar las alertas.</td></tr>'
    } finally {
      button.disabled = false
      button.textContent = 'Actualizar'
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    $('refreshDashboard').addEventListener('click', load)
    load()
  })
})()
