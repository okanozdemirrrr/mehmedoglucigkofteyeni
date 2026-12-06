import { Fragment, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { formatCurrency, formatDate } from '../../utils/format'
import StatusBadge from '../../components/StatusBadge'
import { StackTableWrap, stackTableClass } from '../../components/StackTable'

import { ACTIVE_STATUSES, NEXT_STATUS, NEXT_STATUS_ACTION_LABELS } from '../../lib/orderStatus'

const STATUS_LABELS = NEXT_STATUS_ACTION_LABELS

/** PENDING siparişler yalnızca admin "Onayla" ile PREPARING'e alınır */
const APPROVE_STATUS = 'PREPARING'

export default function AdminDashboard() {
  const [totalRevenue, setTotalRevenue] = useState(0)
  const [totalReceivable, setTotalReceivable] = useState(0)
  const [pendingCount, setPendingCount] = useState(0)
  const [activeOrders, setActiveOrders] = useState([])
  const [archivedOrders, setArchivedOrders] = useState([])
  const [riskDealers, setRiskDealers] = useState([])
  const [pendingReturns, setPendingReturns] = useState([])
  const [returnActionId, setReturnActionId] = useState(null)
  const [approvingOrderId, setApprovingOrderId] = useState(null)
  const [loading, setLoading] = useState(true)
  const [expandedOrders, setExpandedOrders] = useState({})
  const [orderError, setOrderError] = useState('')

  useEffect(() => {
    void fetchDashboardData()

    if (!supabase) return undefined

    let refreshTimer = null
    const scheduleRefresh = () => {
      if (refreshTimer) window.clearTimeout(refreshTimer)
      // Realtime tetiklerinde ekranı "Yükleniyor..." ile silme
      refreshTimer = window.setTimeout(() => {
        void fetchDashboardData({ silent: true })
      }, 1200)
    }

    const channel = supabase
      .channel('admin-dashboard-live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'orders' },
        scheduleRefresh
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'return_requests' },
        scheduleRefresh
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'transactions' },
        scheduleRefresh
      )
      .subscribe()

    return () => {
      if (refreshTimer) window.clearTimeout(refreshTimer)
      void supabase.removeChannel(channel)
    }
  }, [])

  async function fetchDashboardData({ silent = false } = {}) {
    if (!silent) setLoading(true)

    const sevenDaysAgo = new Date()
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7)
    const since = sevenDaysAgo.toISOString()

    const [kpiRes, activeRes, archiveRes, dealersRes, returnsRes] = await Promise.all([
      supabase.rpc('admin_dashboard_kpi'),
      supabase
        .from('orders')
        .select(
          'id, total_amount, status, created_at, dealers ( name ), order_items ( id, quantity, unit_price, product:products ( name, product_code ), selected_modifiers_jsonb )'
        )
        .in('status', ACTIVE_STATUSES)
        .order('created_at', { ascending: false })
        .limit(60),
      supabase
        .from('orders')
        .select('id, total_amount, updated_at, dealers ( name )')
        .eq('status', 'DELIVERED')
        .gte('updated_at', since)
        .order('updated_at', { ascending: false })
        .limit(40),
      supabase.from('dealers').select('id, name').order('name'),
      supabase
        .from('return_requests')
        .select('id, product_name, quantity, reason, created_at, dealers ( name )')
        .eq('status', 'PENDING')
        .order('created_at', { ascending: false })
        .limit(40),
    ])

    const kpi = kpiRes.data || {}
    const balanceByDealer = kpi.dealer_balances || {}

    // RPC yoksa (migration öncesi) güvenli geri dönüş
    if (kpiRes.error) {
      const [deliveredRes, transactionsRes, pendingRes] = await Promise.all([
        supabase.from('orders').select('total_amount').eq('status', 'DELIVERED'),
        supabase.from('transactions').select('dealer_id, transaction_type, amount'),
        supabase.from('orders').select('id', { count: 'exact', head: true }).eq('status', 'PENDING'),
      ])
      setTotalRevenue(
        (deliveredRes.data || []).reduce((sum, o) => sum + Number(o.total_amount), 0)
      )
      const fallbackBalances = {}
      for (const tx of transactionsRes.data || []) {
        if (!fallbackBalances[tx.dealer_id]) fallbackBalances[tx.dealer_id] = 0
        fallbackBalances[tx.dealer_id] +=
          tx.transaction_type === 'DEBT' ? Number(tx.amount) : -Number(tx.amount)
      }
      setTotalReceivable(
        Object.values(fallbackBalances).reduce((sum, bal) => sum + Math.max(bal, 0), 0)
      )
      setPendingCount(pendingRes.count || 0)
      const risk = (dealersRes.data || [])
        .map((d) => ({ ...d, balance: fallbackBalances[d.id] || 0 }))
        .sort((a, b) => b.balance - a.balance)
      setRiskDealers(risk)
    } else {
      setTotalRevenue(Number(kpi.total_revenue) || 0)
      setTotalReceivable(Number(kpi.total_receivable) || 0)
      setPendingCount(Number(kpi.pending_count) || 0)
      const risk = (dealersRes.data || [])
        .map((d) => ({
          ...d,
          balance: Number(balanceByDealer[d.id] ?? balanceByDealer[String(d.id)] ?? 0),
        }))
        .sort((a, b) => b.balance - a.balance)
      setRiskDealers(risk)
    }

    setActiveOrders(activeRes.data || [])
    setArchivedOrders(archiveRes.data || [])
    setPendingReturns(returnsRes.data || [])
    if (!silent) setLoading(false)
  }

  async function updateOrderStatus(orderId, newStatus) {
    const { error } = await supabase
      .from('orders')
      .update({ status: newStatus })
      .eq('id', orderId)

    if (error) {
      setOrderError('Sipariş durumu güncellenemedi: ' + error.message)
      return
    }
    setOrderError('')
    await fetchDashboardData({ silent: true })
  }

  async function approveOrder(orderId) {
    setApprovingOrderId(orderId)
    await updateOrderStatus(orderId, APPROVE_STATUS)
    setApprovingOrderId(null)
  }

  async function handleReturnAction(returnId, action) {
    setReturnActionId(returnId)
    const rpcName = action === 'approve' ? 'approve_return_request' : 'reject_return_request'
    const { error } = await supabase.rpc(rpcName, { p_return_id: returnId })
    setReturnActionId(null)
    if (!error) fetchDashboardData()
  }

  function toggleOrderExpand(orderId) {
    setExpandedOrders((prev) => ({
      ...prev,
      [orderId]: !prev[orderId],
    }))
  }

  if (loading) {
    return <p className="text-sm text-gray-500">Kokpit yükleniyor...</p>
  }

  return (
    <div className="space-y-6">
      <h1 className="text-lg font-semibold text-gray-900">Komuta Merkezi</h1>

      {/* KPI Satırı */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-gray-200 rounded-sm p-5">
          <p className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-1">
            Toplam Ciro
          </p>
          <p className="text-2xl font-semibold text-gray-900">{formatCurrency(totalRevenue)}</p>
          <p className="text-xs text-gray-400 mt-1">Teslim edilen siparişler</p>
        </div>

        <div className="bg-white border border-gray-200 rounded-sm p-5">
          <p className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-1">
            Toplam Alacak
          </p>
          <p className="text-2xl font-semibold text-gray-900">{formatCurrency(totalReceivable)}</p>
          <p className="text-xs text-gray-400 mt-1">Bayi cari bakiyeleri toplamı</p>
        </div>

        <div className="bg-white border border-gray-200 rounded-sm p-5">
          <p className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-1">
            Bekleyen Sipariş
          </p>
          <p className="text-2xl font-semibold text-orange-700">{pendingCount}</p>
          <p className="text-xs text-gray-400 mt-1">Onay bekleyen siparişler</p>
        </div>
      </div>

      {/* Orta: Aktif Operasyon + Arşiv */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white border border-gray-200 rounded-sm">
          <div className="px-5 py-4 border-b border-gray-200 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-gray-900">Aktif Operasyon</h2>
              <p className="text-xs text-gray-400 mt-0.5">Onay bekleyen, hazırlanan ve yoldaki siparişler</p>
            </div>
            <Link
              to="/admin/siparisler"
              className="shrink-0 inline-flex items-center min-h-11 text-xs font-medium text-[#580F1C] hover:underline"
            >
              Tüm siparişler →
            </Link>
          </div>

          {orderError && (
            <p className="mx-5 mt-4 text-sm text-red-700 bg-red-50 border border-red-200 rounded-sm px-3 py-2">
              {orderError}
            </p>
          )}

          {activeOrders.length === 0 ? (
            <p className="px-5 py-8 text-sm text-gray-400 text-center">Aktif sipariş bulunmuyor.</p>
          ) : (
            <StackTableWrap>
              <table className={stackTableClass()}>
                <thead>
                  <tr className="border-b border-gray-100 bg-gray-50">
                    <th className="text-left px-3 md:px-5 py-2.5 text-xs font-medium text-gray-500">Bayi</th>
                    <th className="text-left px-3 md:px-5 py-2.5 text-xs font-medium text-gray-500">Tutar</th>
                    <th className="text-left px-3 md:px-5 py-2.5 text-xs font-medium text-gray-500">Durum</th>
                    <th className="text-left px-3 md:px-5 py-2.5 text-xs font-medium text-gray-500">Tarih</th>
                    <th className="text-left px-3 md:px-5 py-2.5 text-xs font-medium text-gray-500">İşlem</th>
                  </tr>
                </thead>
                <tbody>
                  {activeOrders.map((order) => {
                    const isExpanded = expandedOrders[order.id]
                    return (
                      <Fragment key={order.id}>
                        <tr className="border-b border-gray-50 hover:bg-gray-50/50">
                          <td data-label="Bayi" className="px-3 md:px-5 py-3 text-gray-900">
                            <button
                              type="button"
                              onClick={() => toggleOrderExpand(order.id)}
                              className="inline-flex items-center gap-2 min-h-11 max-w-full text-left text-gray-900"
                              aria-expanded={isExpanded}
                              aria-label="Sipariş detaylarını göster/gizle"
                            >
                              <span className="text-gray-400 shrink-0" aria-hidden="true">
                                {isExpanded ? (
                                  <ChevronDown className="w-4 h-4" />
                                ) : (
                                  <ChevronRight className="w-4 h-4" />
                                )}
                              </span>
                              <span className="break-words">{order.dealers?.name || '-'}</span>
                            </button>
                          </td>
                          <td data-label="Tutar" className="px-3 md:px-5 py-3 font-medium text-gray-900">
                            {formatCurrency(order.total_amount)}
                          </td>
                          <td data-label="Durum" className="px-3 md:px-5 py-3">
                            <StatusBadge status={order.status} />
                          </td>
                          <td data-label="Tarih" className="px-3 md:px-5 py-3 text-gray-500 text-xs">
                            {formatDate(order.created_at)}
                          </td>
                          <td data-label="" className="stack-actions px-3 md:px-5 py-3">
                            {order.status === 'PENDING' ? (
                              <button
                                type="button"
                                disabled={approvingOrderId === order.id}
                                onClick={() => approveOrder(order.id)}
                                className="text-xs min-h-11 px-4 py-2 font-medium text-white bg-green-600 rounded-sm hover:bg-green-700 disabled:opacity-50"
                              >
                                {approvingOrderId === order.id ? 'Onaylanıyor...' : 'Onayla'}
                              </button>
                            ) : (
                              NEXT_STATUS[order.status] && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateOrderStatus(order.id, NEXT_STATUS[order.status])
                                  }
                                  className="text-xs min-h-11 px-3 py-2 border border-gray-300 rounded-sm text-gray-700 hover:bg-gray-100"
                                >
                                  {STATUS_LABELS[NEXT_STATUS[order.status]]}
                                </button>
                              )
                            )}
                          </td>
                        </tr>
                        {isExpanded && (
                          <tr className="stack-expand-row bg-gray-50">
                            <td colSpan="5" data-label="" className="px-3 md:px-5 py-4">
                              <div className="space-y-2">
                                <p className="text-xs font-semibold text-gray-700 mb-2">Sipariş İçeriği:</p>
                                {order.order_items && order.order_items.length > 0 ? (
                                  <ul className="space-y-1.5">
                                    {order.order_items.map((item) => {
                                      const options = item.selected_modifiers_jsonb
                                        ? Object.entries(item.selected_modifiers_jsonb)
                                            .map(([key, val]) => `${key}: ${val}`)
                                            .join(', ')
                                        : null
                                      return (
                                        <li key={item.id} className="text-sm text-gray-800 break-words">
                                          <span className="font-medium">{item.quantity} x</span>{' '}
                                          {item.product?.product_code && (
                                            <span className="font-mono text-xs text-gray-500 mr-1">
                                              {item.product.product_code}
                                            </span>
                                          )}
                                          {item.product?.name || 'Ürün adı yok'}
                                          {options && (
                                            <span className="text-xs text-gray-600 ml-2">
                                              ({options})
                                            </span>
                                          )}
                                        </li>
                                      )
                                    })}
                                  </ul>
                                ) : (
                                  <p className="text-xs text-gray-400">Sipariş içeriği bulunamadı.</p>
                                )}
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </StackTableWrap>
          )}
        </div>

        <div className="bg-white border border-gray-200 rounded-sm">
          <div className="px-5 py-4 border-b border-gray-200 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-gray-900">Son 7 Gün Arşivi</h2>
              <p className="text-xs text-gray-400 mt-0.5">Teslim edilen siparişler</p>
            </div>
            <Link
              to="/admin/siparisler"
              className="shrink-0 inline-flex items-center min-h-11 text-xs font-medium text-[#580F1C] hover:underline"
            >
              Tümü →
            </Link>
          </div>

          {archivedOrders.length === 0 ? (
            <p className="px-5 py-8 text-sm text-gray-400 text-center">Son 7 günde teslimat yok.</p>
          ) : (
            <ul className="divide-y divide-gray-50 max-h-96 overflow-y-auto">
              {archivedOrders.map((order) => (
                <li key={order.id} className="px-5 py-3">
                  <p className="text-sm font-medium text-gray-900">{order.dealers?.name || '-'}</p>
                  <div className="flex justify-between mt-1">
                    <span className="text-xs text-gray-500">{formatDate(order.updated_at)}</span>
                    <span className="text-sm font-medium text-gray-900">
                      {formatCurrency(order.total_amount)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Bekleyen İade Talepleri */}
      <div className="bg-white border border-gray-200 rounded-sm">
        <div className="px-5 py-4 border-b border-gray-200">
          <h2 className="text-sm font-semibold text-gray-900">Bekleyen İade Talepleri</h2>
          <p className="text-xs text-gray-400 mt-0.5">
            Onaylandığında bayi borcu güncel fiyattan otomatik düşülür
          </p>
        </div>

        {pendingReturns.length === 0 ? (
          <p className="px-5 py-8 text-sm text-gray-400 text-center">Bekleyen iade talebi yok.</p>
        ) : (
          <StackTableWrap>
            <table className={stackTableClass()}>
              <thead>
                <tr className="border-b border-gray-100 bg-gray-50">
                  <th className="text-left px-5 py-2.5 text-xs font-medium text-gray-500">Bayi</th>
                  <th className="text-left px-5 py-2.5 text-xs font-medium text-gray-500">Ürün</th>
                  <th className="text-left px-5 py-2.5 text-xs font-medium text-gray-500">Miktar</th>
                  <th className="text-left px-5 py-2.5 text-xs font-medium text-gray-500">Sebep</th>
                  <th className="text-left px-5 py-2.5 text-xs font-medium text-gray-500">Tarih</th>
                  <th className="text-left px-5 py-2.5 text-xs font-medium text-gray-500">İşlem</th>
                </tr>
              </thead>
              <tbody>
                {pendingReturns.map((req) => (
                  <tr key={req.id} className="border-b border-gray-50 hover:bg-gray-50/50">
                    <td data-label="Bayi" className="px-5 py-3 text-gray-900">
                      {req.dealers?.name || '-'}
                    </td>
                    <td data-label="Ürün" className="px-5 py-3 text-gray-900">
                      {req.product_name}
                    </td>
                    <td data-label="Miktar" className="px-5 py-3 text-gray-700">
                      {req.quantity}
                    </td>
                    <td data-label="Sebep" className="px-5 py-3 text-gray-600">
                      {req.reason}
                    </td>
                    <td data-label="Tarih" className="px-5 py-3 text-xs text-gray-500">
                      {formatDate(req.created_at)}
                    </td>
                    <td data-label="İşlem" className="stack-actions px-5 py-3">
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={returnActionId === req.id}
                          onClick={() => handleReturnAction(req.id, 'approve')}
                          className="text-xs px-2 py-1 bg-[#580F1C] text-white rounded-sm hover:bg-[#3d0a13] disabled:opacity-50"
                        >
                          Onayla
                        </button>
                        <button
                          type="button"
                          disabled={returnActionId === req.id}
                          onClick={() => handleReturnAction(req.id, 'reject')}
                          className="text-xs px-2 py-1 border border-gray-300 rounded-sm text-gray-700 hover:bg-gray-100 disabled:opacity-50"
                        >
                          Reddet
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </StackTableWrap>
        )}
      </div>

      {/* Alt: Cari Risk Raporu */}
      <div className="bg-white border border-gray-200 rounded-sm">
        <div className="px-5 py-4 border-b border-gray-200">
          <h2 className="text-sm font-semibold text-gray-900">Cari Risk Raporu</h2>
          <p className="text-xs text-gray-400 mt-0.5">En yüksek borçtan en düşüğe sıralı</p>
        </div>

        {riskDealers.length === 0 ? (
          <p className="px-5 py-8 text-sm text-gray-400 text-center">Kayıtlı bayi bulunmuyor.</p>
        ) : (
          <StackTableWrap>
            <table className={stackTableClass()}>
              <thead>
                <tr className="border-b border-gray-100 bg-gray-50">
                  <th className="text-left px-5 py-2.5 text-xs font-medium text-gray-500">#</th>
                  <th className="text-left px-5 py-2.5 text-xs font-medium text-gray-500">Bayi</th>
                  <th className="text-right px-5 py-2.5 text-xs font-medium text-gray-500">Bakiye</th>
                  <th className="text-right px-5 py-2.5 text-xs font-medium text-gray-500"></th>
                </tr>
              </thead>
              <tbody>
                {riskDealers.map((dealer, index) => (
                  <tr key={dealer.id} className="border-b border-gray-50 hover:bg-gray-50/50">
                    <td data-label="#" className="px-5 py-3 text-gray-400 text-xs">
                      {index + 1}
                    </td>
                    <td data-label="Bayi" className="px-5 py-3 text-gray-900 font-medium">
                      {dealer.name}
                    </td>
                    <td
                      data-label="Bakiye"
                      className={`px-5 py-3 text-right font-semibold ${
                        dealer.balance > 0 ? 'text-red-700' : 'text-gray-900'
                      }`}
                    >
                      {formatCurrency(dealer.balance)}
                    </td>
                    <td data-label="" className="stack-actions px-5 py-3 text-right">
                      <Link
                        to={`/admin/bayiler/${dealer.id}`}
                        className="text-xs px-2 py-1 border border-gray-300 rounded-sm text-gray-700 hover:bg-gray-100"
                      >
                        Detay
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </StackTableWrap>
        )}
      </div>
    </div>
  )
}
