import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import OrderHistoryTable from '../../components/OrderHistoryTable'
import { NEXT_STATUS, NEXT_STATUS_ACTION_LABELS } from '../../lib/orderStatus'

const PAGE_SIZE = 50

const FILTERS = [
  { key: 'ALL', label: 'Tümü' },
  { key: 'PENDING', label: 'Onay Bekliyor' },
  { key: 'PREPARING', label: 'Hazırlanıyor' },
  { key: 'ON_THE_WAY', label: 'Yolda' },
  { key: 'DELIVERED', label: 'Teslim Edildi' },
]

const ORDER_SELECT = `
  id,
  total_amount,
  status,
  created_at,
  dealers ( name ),
  order_items (
    id,
    quantity,
    unit_price,
    selected_modifiers_jsonb,
    products ( name, product_code )
  )
`

/** Dağıtıcı: tüm siparişlerin (onaylanmış / teslim edilmiş dahil) tam listesi */
export default function AdminOrders() {
  const [filter, setFilter] = useState('ALL')
  const [orders, setOrders] = useState([])
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState('')
  const [updatingId, setUpdatingId] = useState(null)
  const shownCountRef = useRef(PAGE_SIZE)

  const fetchOrders = useCallback(
    async ({ silent = false, count = PAGE_SIZE } = {}) => {
      if (!silent) setLoading(true)
      let query = supabase
        .from('orders')
        .select(ORDER_SELECT)
        .order('created_at', { ascending: false })
        .range(0, count) // count+1 satır: daha fazlası var mı?
      if (filter !== 'ALL') query = query.eq('status', filter)

      const { data, error: qErr } = await query
      if (qErr) {
        setError('Siparişler yüklenemedi: ' + qErr.message)
      } else {
        const rows = data || []
        setHasMore(rows.length > count)
        setOrders(rows.slice(0, count))
        setError('')
      }
      if (!silent) setLoading(false)
    },
    [filter]
  )

  useEffect(() => {
    shownCountRef.current = PAGE_SIZE
    void fetchOrders()
  }, [fetchOrders])

  useEffect(() => {
    if (!supabase) return undefined
    let timer = null
    const channel = supabase
      .channel('admin-orders-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () => {
        if (timer) window.clearTimeout(timer)
        timer = window.setTimeout(() => {
          void fetchOrders({ silent: true, count: shownCountRef.current })
        }, 1200)
      })
      .subscribe()
    return () => {
      if (timer) window.clearTimeout(timer)
      void supabase.removeChannel(channel)
    }
  }, [fetchOrders])

  async function loadMore() {
    setLoadingMore(true)
    shownCountRef.current += PAGE_SIZE
    await fetchOrders({ silent: true, count: shownCountRef.current })
    setLoadingMore(false)
  }

  async function advanceStatus(order) {
    const next = NEXT_STATUS[order.status]
    if (!next) return
    setUpdatingId(order.id)
    const { error: uErr } = await supabase
      .from('orders')
      .update({ status: next })
      .eq('id', order.id)
    setUpdatingId(null)
    if (uErr) {
      setError('Sipariş durumu güncellenemedi: ' + uErr.message)
      return
    }
    await fetchOrders({ silent: true, count: shownCountRef.current })
  }

  function renderAction(order) {
    const next = NEXT_STATUS[order.status]
    if (!next) return null
    const isApprove = order.status === 'PENDING'
    return (
      <button
        type="button"
        disabled={updatingId === order.id}
        onClick={() => advanceStatus(order)}
        className={
          isApprove
            ? 'whitespace-nowrap text-xs min-h-11 px-4 py-2 font-medium text-white bg-green-600 rounded-sm hover:bg-green-700 disabled:opacity-50'
            : 'whitespace-nowrap text-xs min-h-11 px-3 py-2 border border-gray-300 rounded-sm text-gray-700 hover:bg-gray-100 disabled:opacity-50'
        }
      >
        {updatingId === order.id ? 'Güncelleniyor...' : NEXT_STATUS_ACTION_LABELS[next]}
      </button>
    )
  }

  const activeFilterLabel = FILTERS.find((f) => f.key === filter)?.label

  return (
    <div className="space-y-4">
      <h1 className="text-lg font-semibold text-gray-900">Siparişler</h1>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Durum filtresi">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            role="tab"
            aria-selected={filter === f.key}
            onClick={() => setFilter(f.key)}
            className={`min-h-11 px-3 py-2 text-sm rounded-sm border transition-colors ${
              filter === f.key
                ? 'bg-[#580F1C] text-white border-[#580F1C]'
                : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {error && (
        <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-sm px-3 py-2">
          {error}
        </p>
      )}

      {loading ? (
        <p className="text-sm text-gray-500">Siparişler yükleniyor...</p>
      ) : (
        <>
          <OrderHistoryTable
            orders={orders}
            title={filter === 'ALL' ? 'Tüm Siparişler' : activeFilterLabel}
            subtitle="Satıra dokunarak sipariş kalemlerini görebilirsiniz"
            emptyMessage="Bu filtrede sipariş bulunmuyor."
            showDealer
            renderAction={renderAction}
          />
          {hasMore && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={loadMore}
                disabled={loadingMore}
                className="min-h-11 px-4 py-2 text-sm border border-gray-300 rounded-sm text-gray-700 bg-white hover:bg-gray-50 disabled:opacity-50"
              >
                {loadingMore ? 'Yükleniyor...' : 'Daha fazla göster'}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
