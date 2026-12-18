import type { ReactNode } from 'react';
import { render, screen, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import ItemDetail from './ItemDetail';
import { UserContext, type UserContextValue } from '../contexts/UserContext';

// Mock Recharts
vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  LineChart: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Line: () => <div />,
  XAxis: () => <div />,
  YAxis: () => <div />,
  CartesianGrid: () => <div />,
  Tooltip: () => <div />,
  Legend: () => <div />,
}));

// Mock Lucide icons
vi.mock('lucide-react', () => ({
  ArrowLeft: () => <div />,
  Package: () => <div />,
  History: () => <div />,
  TrendingDown: () => <div />,
  Minus: () => <div />,
  Plus: () => <div />,
  Edit: () => <div />,
  AlertCircle: () => <div />,
  Home: () => <div />,
}));

const mockUser = {
  userId: 'test-user',
  getIdToken: vi.fn().mockResolvedValue('mock-token'),
} as unknown as UserContextValue;

const mockItem = {
  itemId: 'item-1',
  name: 'Test Item',
  unit: 'pcs',
  currentStock: 10,
};

const mockHistory = [
  { historyId: 'h1', type: 'consumption', quantity: 2, date: '2023-01-01T12:00:00Z', memo: 'Used' },
  { historyId: 'h2', type: 'purchase', quantity: 5, date: '2023-01-02T12:00:00Z', memo: 'Bought' },
];

const mockEstimate = {
  estimatedDepletionDate: '2023-01-10T12:00:00Z',
  dailyConsumption: 0.5,
  predictedStock: 8.5,
};

describe('ItemDetail', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  const renderComponent = (itemId = 'item-1') => {
    return render(
      <UserContext.Provider value={mockUser}>
        <MemoryRouter initialEntries={[`/item/${itemId}`]}>
          <Routes>
            <Route path="/item/:itemId" element={<ItemDetail />} />
          </Routes>
        </MemoryRouter>
      </UserContext.Provider>
    );
  };

  it('renders loading state initially', async () => {
    vi.mocked(fetch).mockReturnValue(new Promise(() => {})); // Never resolves
    renderComponent();
    expect(screen.getByRole('status')).toBeInTheDocument();
  });

  it('renders item details and estimate successfully', async () => {
    vi.mocked(fetch).mockImplementation((url) => {
      const urlStr = String(url);
      // estimateは単品取得の応答に同梱される（issue #725）
      if (urlStr.endsWith('/items/item-1')) return Promise.resolve({ ok: true, json: async () => ({ ...mockItem, estimate: mockEstimate }) } as Response);
      if (urlStr.endsWith('/history')) return Promise.resolve({ ok: true, json: async () => mockHistory } as Response);
      return Promise.reject(new Error('Unknown URL'));
    });

    await act(async () => {
      renderComponent();
    });

    await waitFor(() => {
      expect(screen.getByText('Test Item')).toBeInTheDocument();
      expect(screen.getByText('予測')).toBeInTheDocument();
      expect(screen.getByText('8.5')).toBeInTheDocument();
      expect(screen.getByText('記録上は 10 pcs')).toBeInTheDocument();
      expect(screen.getByText('0.5 pcs / 日')).toBeInTheDocument();
    });
  });

  it('renders "Item not found" if item does not exist', async () => {
    vi.mocked(fetch).mockImplementation((url) => {
      const urlStr = String(url);
      if (urlStr.includes('/items/')) return Promise.resolve({ ok: false, status: 404, json: async () => ({ message: 'Item not found' }) } as Response);
      return Promise.resolve({ ok: true, json: async () => ({}) } as Response);
    });

    await act(async () => {
      renderComponent('nonexistent');
    });

    await waitFor(() => {
      expect(screen.getByText('404')).toBeInTheDocument();
      expect(screen.getByText('指定された品目が見つかりませんでした。既に削除された可能性があります。')).toBeInTheDocument();
    });
  });

  it('renders history table correctly', async () => {
    vi.mocked(fetch).mockImplementation((url) => {
      const urlStr = String(url);
      if (urlStr.endsWith('/items/item-1')) return Promise.resolve({ ok: true, json: async () => mockItem } as Response);
      if (urlStr.endsWith('/history')) return Promise.resolve({ ok: true, json: async () => mockHistory } as Response);
      return Promise.resolve({ ok: true, json: async () => ({}) } as Response);
    });

    await act(async () => {
      renderComponent();
    });

    await waitFor(() => {
      expect(screen.getByText('消費')).toBeInTheDocument();
      expect(screen.getByText('購入')).toBeInTheDocument();
      expect(screen.getByText('Used')).toBeInTheDocument();
      expect(screen.getByText('Bought')).toBeInTheDocument();
      // 残量の表示確認
      // mockHistoryは降順で届く想定。
      // 現在の在庫 10
      // 1件目 (h1): consumption 2 -> 直前の在庫は 10.
      // 2件目 (h2): purchase 5 -> 直前の在庫は 10 + 2 = 12. 直前の在庫は 12.
      expect(screen.getByText('10 pcs')).toBeInTheDocument();
      expect(screen.getByText('12 pcs')).toBeInTheDocument();
    });
  });

  it('handles fetch errors gracefully', async () => {
    vi.mocked(fetch).mockRejectedValue(new Error('Fetch failed'));

    await act(async () => {
      renderComponent();
    });

    await waitFor(() => {
      // 取得失敗は「削除済み（404）」と表示せず、通信失敗として案内する（issue #724）
      expect(screen.getByRole('alert')).toHaveTextContent('通信に失敗しました');
    });
    expect(screen.queryByText('404')).not.toBeInTheDocument();
    expect(console.error).toHaveBeenCalled();
  });

  it('handles case with no history', async () => {
    vi.mocked(fetch).mockImplementation((url) => {
      const urlStr = String(url);
      if (urlStr.endsWith('/items/item-1')) return Promise.resolve({ ok: true, json: async () => mockItem } as Response);
      if (urlStr.endsWith('/history')) return Promise.resolve({ ok: true, json: async () => null } as Response); // null or empty
      return Promise.resolve({ ok: true, json: async () => ({}) } as Response);
    });

    await act(async () => {
      renderComponent();
    });

    await waitFor(() => {
      expect(screen.getByText('履歴がありません')).toBeInTheDocument();
    });
  });
});
