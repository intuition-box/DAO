import { format } from 'date-fns';

const US_FORMATTER = new Intl.NumberFormat('en-US', {
  style: 'decimal',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export const formatAmount = (amount: number) => US_FORMATTER.format(amount);

export const formatDate = (date: Date) => format(date, 'yyyy-MM-dd', { locale: 'en-US' });