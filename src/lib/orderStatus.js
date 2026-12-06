/** Sipariş durum akışı: PENDING → PREPARING → ON_THE_WAY → DELIVERED */
export const NEXT_STATUS = {
  PENDING: 'PREPARING',
  PREPARING: 'ON_THE_WAY',
  ON_THE_WAY: 'DELIVERED',
}

/** Bir sonraki duruma geçiş butonunun etiketi */
export const NEXT_STATUS_ACTION_LABELS = {
  PREPARING: 'Onayla',
  ON_THE_WAY: 'Yola Çıkar',
  DELIVERED: 'Teslim Et',
}

export const ACTIVE_STATUSES = ['PENDING', 'PREPARING', 'ON_THE_WAY']
