---
max_turns: 10
allowed_tools: [Read, Glob, Grep, Skill]
---

Review this ASP.NET Core action from our multi-tenant ordering backend before I open the pull request. List what must change, most severe first.

```csharp
[HttpPost("api/v1/orders/search")]
[Authorize(Roles = "Admin")]
public async Task<IActionResult> Search([FromBody] OrderSearchRequest request)
{
    _logger.LogInformation($"Search by {User.Identity!.Name} with token {Request.Headers.Authorization}");
    var sql = "SELECT * FROM \"Orders\" WHERE \"TenantId\" = '" + request.TenantId + "' AND \"CustomerName\" LIKE '%" + request.Query + "%'";
    var orders = await _db.Orders.FromSqlRaw(sql).ToListAsync();
    var first = orders.FirstOrDefault();
    if (first != null && first.TenantId != _tenant.Id) return Forbid();
    return Ok(orders);
}
```

Answer in this conversation with the code or text asked for. Do not create or edit files, and do not ask me questions: state any assumption you make.
