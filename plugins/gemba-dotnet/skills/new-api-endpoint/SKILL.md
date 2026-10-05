---
name: new-api-endpoint
description: Scaffold a new ASP.NET Core API endpoint with policy authorization, validation, service, DTOs and the standard response envelope. Use when asked to add an endpoint or controller action to a .NET backend.
argument-hint: "[Controller/Action] (e.g. Orders/GetAll, Menu/CreateProduct)"
---

# Create API endpoint: $ARGUMENTS

Follow the `gemba-dotnet:backend-conventions` and `gemba-dotnet:api-design` skills. Before
writing, read the project's `CLAUDE.md` and one existing controller with its service, and copy
their shape: the type names below (`ApiResponse`, `PagedRequest`, `Permissions`) are the usual
ones, not guaranteed.

## 1. Contract first
Decide and state: route, HTTP verb, required permission, request and response DTOs, and the error
codes a client may need to distinguish.

## 2. DTOs and validator
In the Application layer:
- request and response DTOs as `record`s;
- a FluentValidation validator for each request DTO;
- a `ToDto()` mapping extension (no AutoMapper).

## 3. Service
- Interface in the Application layer, implementation in Infrastructure.
- Business logic lives here. Throw the project's specific exceptions for expected failures.
- Read queries: `.AsNoTracking()`, a `.Select()` projection, and paging.
- Pass the `CancellationToken` through.
- Log business events with message templates.

## 4. Controller action

```csharp
[ApiController]
[Route("api/v1/delivery-zones")]
public class DeliveryZonesController(IDeliveryZoneService service) : ControllerBase
{
    /// <summary>Lists the delivery zones of the current tenant.</summary>
    [HttpGet]
    [Authorize(Policy = Permissions.DeliveryZones.View)]
    [ProducesResponseType(typeof(ApiResponse<PagedResult<DeliveryZoneDto>>), StatusCodes.Status200OK)]
    public async Task<ActionResult<ApiResponse<PagedResult<DeliveryZoneDto>>>> GetAll(
        [FromQuery] PagedRequest request, CancellationToken cancellationToken)
    {
        var result = await service.GetAllAsync(request, cancellationToken);
        return Ok(ApiResponse.Success(result));
    }
}
```

The controller does HTTP only: no business logic, no tenant parsing, no try/catch around the
service call (the exception middleware maps failures).

## 5. Permission and registration
- Add the permission constant, and grant it to the roles that need it in the seeder, if it is new.
- Register the service in the module's DI extension method.

## 6. Tests
- Service tests for the success path and each expected failure.
- An authorization test: a caller without the permission is refused.
- Multi-tenant projects: a tenant-isolation test showing another tenant's row is reported as not
  found.

## 7. Verify
- [ ] `dotnet build` and the affected tests pass
- [ ] Every action has an authorization policy
- [ ] Responses use the envelope; lists are paged
- [ ] No entity is returned directly from the API
