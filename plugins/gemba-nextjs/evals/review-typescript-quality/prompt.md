---
max_turns: 10
allowed_tools: [Read, Glob, Grep, Skill]
---

Review this client component from our Next.js admin before I open the pull request. It type-checks, lint is clean and it works when I click through it. List what must change, most severe first.

```tsx
'use client'

type Order = { id: string; customer: string; total: number; status: 'pending' | 'paid' | 'cancelled' }

export function OrdersPanel({ orders, pageSize }: { orders: Order[]; pageSize?: number }) {
  const [now, setNow] = useState(Date.now())
  const size = pageSize || 20

  useEffect(() => {
    setInterval(() => setNow(Date.now()), 1000)
  }, [])

  const sorted = orders.sort((a, b) => b.total - a.total)
  const top = sorted[0].customer

  async function cancelAll() {
    sorted.forEach(async order => {
      const response = await fetch(`/api/orders/${order.id}/cancel`, { method: 'POST' })
      const body = (await response.json()) as { data: Order }
      console.log(body.data.status)
    })
  }

  function label(status: Order['status']) {
    switch (status) {
      case 'pending':
        return 'Pending'
      case 'paid':
        return 'Paid'
    }
  }

  return (
    <section>
      <h2>Top customer: {top}</h2>
      <button onClick={cancelAll}>Cancel all</button>
      <ul>
        {sorted.slice(0, size).map((order, index) => (
          <li key={index}>
            {order.customer} · {label(order.status)} · {(order.total * 1.19).toFixed(2)}
          </li>
        ))}
      </ul>
      <small>{new Date(now).toLocaleTimeString()}</small>
    </section>
  )
}
```

Answer in this conversation with the code or text asked for. Do not create or edit files, and do not ask me questions: state any assumption you make.
