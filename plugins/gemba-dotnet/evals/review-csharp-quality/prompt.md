---
max_turns: 10
allowed_tools: [Read, Glob, Grep, Skill]
---

Review this service method from our ASP.NET Core ordering backend before I open the pull request. It compiles and its test passes. List what must change, most severe first.

```csharp
public class InvoiceService(AppDbContext db, ILogger<InvoiceService> logger)
{
    public async Task<InvoiceSummaryDto> BuildSummaryAsync(Guid customerId, CancellationToken cancellationToken)
    {
        var customer = db.Customers.FirstOrDefault(c => c.Id == customerId)!;
        var orders = db.Orders.Where(o => o.CustomerId == customerId).AsEnumerable().Where(o => o.Status == OrderStatus.Paid);

        double total = 0;
        foreach (var order in orders) total += (double)order.Amount;

        try
        {
            var client = new HttpClient();
            var rate = client.GetStringAsync("https://rates.internal/tnd").Result;
            total *= double.Parse(rate);
        }
        catch (Exception ex)
        {
            logger.LogError($"Rate lookup failed for {customerId}: {ex.Message}");
            throw ex;
        }

        return new InvoiceSummaryDto(customer.Name, orders.Count(), total, DateTime.Now);
    }
}
```

Answer in this conversation with the code or text asked for. Do not create or edit files, and do not ask me questions: state any assumption you make.
