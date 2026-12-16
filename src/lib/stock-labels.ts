const movementLabels: Record<string, string> = {
  opening: 'Abertura', purchase: 'Compra', sale: 'Venda', return: 'Devolução',
  transfer_in: 'Transferência recebida', transfer_out: 'Transferência expedida',
  adjustment_in: 'Ajuste positivo', adjustment_out: 'Ajuste negativo',
  loss: 'Perda', damage: 'Avaria', expiry: 'Vencimento',
  internal_use: 'Consumo interno', production: 'Produção', reversal: 'Estorno',
};

export function movementLabel(kind: string): string {
  return movementLabels[kind] ?? kind.replaceAll('_', ' ');
}

const transferStatusLabels: Record<string, string> = {
  requested: 'Solicitada', approved: 'Aprovada', picked: 'Separada',
  shipped: 'Expedida', received: 'Recebida', completed: 'Concluída',
  cancelled: 'Cancelada',
};

export function transferStatusLabel(status: string): string {
  return transferStatusLabels[status] ?? status;
}

const inventoryStatusLabels: Record<string, string> = {
  open: 'Aberta', review: 'Em conferência', closed: 'Fechada',
  cancelled: 'Cancelada',
};

export function inventoryStatusLabel(status: string): string {
  return inventoryStatusLabels[status] ?? status;
}
