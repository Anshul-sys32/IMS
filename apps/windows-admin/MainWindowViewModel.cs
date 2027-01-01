using System.Collections.ObjectModel;
using System.ComponentModel;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Runtime.CompilerServices;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace IMS.WindowsAdmin;

public sealed class MainWindowViewModel : INotifyPropertyChanged
{
    private static readonly JsonSerializerOptions OmitNulls = new() { DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull };
    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromSeconds(20) };
    private readonly string _apiBaseUrl = (Environment.GetEnvironmentVariable("IMS_API_BASE_URL") ?? "http://127.0.0.1:8787").TrimEnd('/');
    private string _bearerToken = string.Empty;
    private string _status = "Disconnected";
    private string _message = "Enter an authorized short-lived bearer session. Configure IMS_API_BASE_URL for the target API.";

    public event PropertyChangedEventHandler? PropertyChanged;

    public ObservableCollection<InventoryBalanceView> Balances { get; } = [];
    public ObservableCollection<ConsignmentView> Consignments { get; } = [];
    public ObservableCollection<TruckTripView> TruckTrips { get; } = [];
    public ObservableCollection<LookupOption> Locations { get; } = [];
    public ObservableCollection<LookupOption> Godowns { get; } = [];
    public ObservableCollection<LookupOption> CylinderTypes { get; } = [];
    public ObservableCollection<ActivityView> Activity { get; } = [];
    public ObservableCollection<ActivityMonthGroup> ActivityGroups { get; } = [];
    public ObservableCollection<DispatchLineView> DispatchLines { get; } = [new DispatchLineView()];
    public string DisplayName { get; private set; } = "";
    public string Role { get; private set; } = "";
    public string SelectedAdjustmentLocationId { get; set; } = "";
    public string SelectedAdjustmentCylinderTypeId { get; set; } = "";
    public string SelectedAdjustmentState { get; set; } = "EMPTY_GOOD";
    public int AdjustmentQuantity { get; set; }
    public string AdjustmentReason { get; set; } = "PHYSICAL_COUNT_CORRECTION";
    public string AdjustmentNote { get; set; } = "";
    public string SelectedTransferSourceId { get; set; } = "";
    public string SelectedTransferDestinationId { get; set; } = "";
    public string SelectedTransferCylinderTypeId { get; set; } = "";
    public string SelectedTransferState { get; set; } = "EMPTY_GOOD";
    public int TransferQuantity { get; set; }
    public string TransferNote { get; set; } = "";
    public string BearerToken { get => _bearerToken; set { _bearerToken = value; OnPropertyChanged(); } }
    public string Status { get => _status; set { _status = value; OnPropertyChanged(); } }
    public string Message { get => _message; set { _message = value; OnPropertyChanged(); } }
    public string TripNumber { get; set; } = "";
    public string TruckLocationId { get; set; } = "";
    public string SourceLocationId { get; set; } = "";
    public string DriverUserId { get; set; } = "";
    public string DispatchCylinderTypeId { get; set; } = "";
    public int DispatchQuantity { get; set; }
    public string DispatchNote { get; set; } = "";
    public string ChallanReference { get; set; } = "";
    public int ExpectedFilledQuantity { get; set; }

    public async Task LoadInventoryAsync()
    {
        if (string.IsNullOrWhiteSpace(BearerToken))
        {
            Status = "Session incomplete";
            Message = "A valid bearer session token is required.";
            return;
        }

        using var request = new HttpRequestMessage(HttpMethod.Get, _apiBaseUrl + "/api/v1/inventory/balances");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", BearerToken.Trim());

        try
        {
            using var response = await _http.SendAsync(request);
            var body = await response.Content.ReadAsStringAsync();
            if (!response.IsSuccessStatusCode)
            {
                Status = "Session denied";
                Message = body;
                return;
            }

            using var profileRequest = new HttpRequestMessage(HttpMethod.Get, _apiBaseUrl + "/api/v1/me");
            profileRequest.Headers.Authorization = new AuthenticationHeaderValue("Bearer", BearerToken.Trim());
            using var profileResponse = await _http.SendAsync(profileRequest);
            if (!profileResponse.IsSuccessStatusCode) { Status = "Session denied"; Message = "Unable to resolve the authenticated administrator."; return; }
            using var profileDocument = JsonDocument.Parse(await profileResponse.Content.ReadAsStringAsync());
            var user = profileDocument.RootElement.GetProperty("user");
            Role = user.GetProperty("role").GetString() ?? "";
            DisplayName = user.GetProperty("display_name").GetString() ?? "";
            OnPropertyChanged(nameof(Role));
            OnPropertyChanged(nameof(DisplayName));
            if (Role is not ("ADMIN" or "MASTER_ADMIN")) { Status = "Admin access required"; Message = "The Windows administration system is restricted to administrator accounts."; return; }

            using var document = JsonDocument.Parse(body);
            if (!document.RootElement.TryGetProperty("balances", out var balances)) return;
            Balances.Clear();
            foreach (var balance in balances.EnumerateArray())
            {
                Balances.Add(new InventoryBalanceView
                {
                    LocationId = balance.GetProperty("location_id").GetString() ?? "",
                    CylinderTypeId = balance.GetProperty("cylinder_type_id").GetString() ?? "",
                    InventoryState = balance.GetProperty("inventory_state").GetString() ?? "",
                    Quantity = balance.GetProperty("quantity").GetInt32()
                });
            }
            await LoadLookupsAsync();
            await LoadActivityAsync();
            Status = "Session active";
            Message = $"{Balances.Count} authoritative balance records loaded for {DisplayName}.";
        }
        catch (Exception error) when (error is HttpRequestException or TaskCanceledException)
        {
            Status = "API unavailable";
            Message = "The local or configured API could not be reached.";
        }
    }


    private async Task LoadLookupsAsync()
    {
        await LoadLookupAsync("/api/v1/locations", "locations", Locations);
        Godowns.Clear();
        foreach (var location in Locations.Where(x => x.LocationType is "INNER_GODOWN" or "OUTER_GODOWN")) Godowns.Add(location);
        await LoadLookupAsync("/api/v1/cylinder-types", "cylinder_types", CylinderTypes);
        if (string.IsNullOrEmpty(SelectedAdjustmentLocationId))
            SelectedAdjustmentLocationId = Godowns.FirstOrDefault(x => x.LocationType == "OUTER_GODOWN")?.Id ?? "";
        if (string.IsNullOrEmpty(SelectedTransferSourceId))
            SelectedTransferSourceId = Godowns.FirstOrDefault(x => x.LocationType == "OUTER_GODOWN")?.Id ?? "";
        if (string.IsNullOrEmpty(SelectedTransferDestinationId))
            SelectedTransferDestinationId = Godowns.FirstOrDefault(x => x.LocationType == "INNER_GODOWN")?.Id ?? "";
        if (string.IsNullOrEmpty(SourceLocationId)) SourceLocationId = Locations.FirstOrDefault(x => x.LocationType == "OUTER_GODOWN")?.Id ?? "";
        if (string.IsNullOrEmpty(DispatchCylinderTypeId)) DispatchCylinderTypeId = CylinderTypes.FirstOrDefault()?.Id ?? "";
        if (string.IsNullOrEmpty(SelectedAdjustmentCylinderTypeId))
            SelectedAdjustmentCylinderTypeId = CylinderTypes.FirstOrDefault()?.Id ?? "";
        if (string.IsNullOrEmpty(SelectedTransferCylinderTypeId))
            SelectedTransferCylinderTypeId = CylinderTypes.FirstOrDefault()?.Id ?? "";
        OnPropertyChanged(nameof(SelectedAdjustmentLocationId));
        OnPropertyChanged(nameof(SelectedTransferSourceId));
        OnPropertyChanged(nameof(SelectedTransferDestinationId));
        OnPropertyChanged(nameof(SelectedAdjustmentCylinderTypeId));
        OnPropertyChanged(nameof(SelectedTransferCylinderTypeId));
        OnPropertyChanged(nameof(SourceLocationId));
        OnPropertyChanged(nameof(DispatchCylinderTypeId));
    }

    private async Task LoadLookupAsync(string path, string propertyName, ObservableCollection<LookupOption> target)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, _apiBaseUrl + path);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", BearerToken.Trim());
        using var response = await _http.SendAsync(request);
        if (!response.IsSuccessStatusCode) return;
        using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        target.Clear();
        foreach (var row in document.RootElement.GetProperty(propertyName).EnumerateArray())
        {
            var id = row.GetProperty("id").GetString() ?? "";
            var name = row.GetProperty("name").GetString() ?? id;
            var locationType = row.TryGetProperty("location_type", out var type) ? type.GetString() ?? "" : "";
            target.Add(new LookupOption { Id = id, Name = name, LocationType = locationType });
        }
    }

    public async Task CreateStockAdjustmentAsync()
    {
        if (AdjustmentQuantity == 0 || string.IsNullOrWhiteSpace(SelectedAdjustmentLocationId) || string.IsNullOrWhiteSpace(SelectedAdjustmentCylinderTypeId))
        {
            Status = "Invalid adjustment";
            Message = "Select a godown and cylinder type and enter a non-zero signed quantity.";
            return;
        }
        var payload = JsonSerializer.Serialize(new {
            location_id = SelectedAdjustmentLocationId,
            cylinder_type_id = SelectedAdjustmentCylinderTypeId,
            inventory_state = SelectedAdjustmentState,
            adjustment_quantity = AdjustmentQuantity,
            reason = string.IsNullOrWhiteSpace(AdjustmentReason) ? "OTHER" : AdjustmentReason,
            note = string.IsNullOrWhiteSpace(AdjustmentNote) ? null : AdjustmentNote
        }, OmitNulls);
        var created = await PostJsonDocumentAsync("/api/v1/stock-adjustments", payload);
        if (created is null) return;
        var id = created.RootElement.GetProperty("stock_adjustment").GetProperty("id").GetString();
        created.Dispose();
        if (string.IsNullOrWhiteSpace(id)) return;
        if (await PostJsonAsync("/api/v1/stock-adjustments/" + id + "/approve", "{}", "Stock adjustment posted to the ledger."))
        {
            AdjustmentQuantity = 0;
            AdjustmentNote = "";
            OnPropertyChanged(nameof(AdjustmentQuantity));
            OnPropertyChanged(nameof(AdjustmentNote));
            await LoadInventoryAsync();
        }
    }

    public async Task TransferStockAsync()
    {
        if (TransferQuantity <= 0 || string.IsNullOrWhiteSpace(SelectedTransferSourceId) ||
            string.IsNullOrWhiteSpace(SelectedTransferDestinationId) || SelectedTransferSourceId == SelectedTransferDestinationId)
        {
            Status = "Invalid transfer";
            Message = "Choose two different godowns and a positive quantity.";
            return;
        }
        var payload = JsonSerializer.Serialize(new {
            source_location_id = SelectedTransferSourceId,
            destination_location_id = SelectedTransferDestinationId,
            cylinder_type_id = SelectedTransferCylinderTypeId,
            inventory_state = SelectedTransferState,
            quantity = TransferQuantity,
            note = string.IsNullOrWhiteSpace(TransferNote) ? null : TransferNote
        }, OmitNulls);
        if (await PostJsonAsync("/api/v1/inventory/transfers", payload, "Godown transfer posted to the ledger."))
        {
            TransferQuantity = 0;
            TransferNote = "";
            OnPropertyChanged(nameof(TransferQuantity));
            OnPropertyChanged(nameof(TransferNote));
            await LoadInventoryAsync();
        }
    }

    public async Task LoadActivityAsync()
    {
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, _apiBaseUrl + "/api/v1/activity?limit=200");
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", BearerToken.Trim());
            using var response = await _http.SendAsync(request);
            if (!response.IsSuccessStatusCode) return;
            using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            Activity.Clear();
            ActivityGroups.Clear();
            var groups = new Dictionary<string, ActivityMonthGroup>();
            foreach (var row in document.RootElement.GetProperty("activity").EnumerateArray())
            {
                var timestamp = row.GetProperty("server_timestamp").GetString() ?? "";
                DateTimeOffset.TryParse(timestamp, out var parsedTimestamp);
                var month = parsedTimestamp.ToString("MMMM yyyy");
                if (!groups.TryGetValue(month, out var group))
                {
                    group = new ActivityMonthGroup { MonthYear = month };
                    groups.Add(month, group);
                    ActivityGroups.Add(group);
                }
                var entry = new ActivityView {
                    ActorName = row.GetProperty("actor_name").GetString() ?? "Unknown user",
                    ActorRole = row.TryGetProperty("actor_role", out var actorRole) ? actorRole.GetString() ?? "" : "",
                    Action = row.GetProperty("transaction_type").GetString() ?? "",
                    CylinderTypeId = row.TryGetProperty("cylinder_type_id", out var cylinderType) ? cylinderType.GetString() ?? "" : "",
                    Quantity = row.TryGetProperty("quantity", out var quantity) && quantity.ValueKind == JsonValueKind.Number ? quantity.GetInt32() : 0,
                    Timestamp = timestamp,
                    DateLabel = parsedTimestamp.ToLocalTime().ToString("dd MMM"),
                    TimeLabel = parsedTimestamp.ToLocalTime().ToString("hh:mm tt"),
                    Note = row.TryGetProperty("reason", out var reason) ? reason.GetString() ?? "" : ""
                };
                Activity.Add(entry);
                group.Events.Add(entry);
            }
        }
        catch (Exception error) when (error is HttpRequestException or TaskCanceledException) { ReportUnreachable(); }
    }

    private async Task<JsonDocument?> PostJsonDocumentAsync(string path, string json)
    {
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, _apiBaseUrl + path);
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", BearerToken.Trim());
            request.Content = new StringContent(json, System.Text.Encoding.UTF8, "application/json");
            using var response = await _http.SendAsync(request);
            var body = await response.Content.ReadAsStringAsync();
            if (!response.IsSuccessStatusCode) { Status = "Operation denied"; Message = body; return null; }
            return JsonDocument.Parse(body);
        }
        catch (Exception error) when (error is HttpRequestException or TaskCanceledException) { ReportUnreachable(); return null; }
    }

    public async Task LoadConsignmentsAsync()
    {
        await LoadCollectionAsync("/api/v1/plant-consignments", "consignments", Consignments, element => new ConsignmentView {
            Id = element.GetProperty("id").GetString() ?? "",
            Status = element.GetProperty("status").GetString() ?? "",
            ChallanReference = element.TryGetProperty("challan_reference", out var challan) ? challan.GetString() ?? "" : ""
        });
    }

    public async Task LoadTruckTripsAsync()
    {
        await LoadCollectionAsync("/api/v1/truck-trips", "trips", TruckTrips, element => new TruckTripView {
            Id = element.GetProperty("id").GetString() ?? "",
            TripNumber = element.GetProperty("trip_number").GetString() ?? "",
            Status = element.GetProperty("status").GetString() ?? "",
            DriverName = element.TryGetProperty("driver_name", out var driver) ? driver.GetString() ?? "" : ""
        });
    }

    public async Task CreateConsignmentAsync()
    {
        if (await PostJsonAsync("/api/v1/plant-consignments", JsonSerializer.Serialize(new { challan_reference = string.IsNullOrWhiteSpace(ChallanReference) ? null : ChallanReference, expected_filled_quantity = ExpectedFilledQuantity, empty_quantity_dispatched = 0 }, OmitNulls), "Consignment created."))
            await LoadConsignmentsAsync();
    }

    public void AddDispatchLine() => DispatchLines.Add(new DispatchLineView());

    public async Task CreateTruckTripAsync()
    {
        var dispatchLines = DispatchLines.Where(line => !string.IsNullOrWhiteSpace(line.CylinderTypeId) && line.Quantity > 0).ToArray();
        if (string.IsNullOrWhiteSpace(TripNumber) || string.IsNullOrWhiteSpace(SourceLocationId) ||
            string.IsNullOrWhiteSpace(TruckLocationId) || string.IsNullOrWhiteSpace(DriverUserId) || dispatchLines.Length == 0)
        {
            Status = "Dispatch incomplete";
            Message = "Trip number, outer godown, truck, staff user ID, cylinder type and positive quantity are required.";
            return;
        }
        var payload = JsonSerializer.Serialize(new {
            trip_number = TripNumber,
            source_location_id = SourceLocationId,
            truck_location_id = TruckLocationId,
            driver_user_id = DriverUserId,
            note = string.IsNullOrWhiteSpace(DispatchNote) ? null : DispatchNote,
            lines = dispatchLines.Select(line => new { cylinder_type_id = line.CylinderTypeId, quantity = line.Quantity }).ToArray()
        }, OmitNulls);
        if (await PostJsonAsync("/api/v1/truck-trips", payload, "Truck dispatch posted; stock moved to the truck."))
        {
            DispatchQuantity = 0;
            DispatchNote = "";
            DispatchLines.Clear();
            DispatchLines.Add(new DispatchLineView());
            OnPropertyChanged(nameof(DispatchQuantity));
            OnPropertyChanged(nameof(DispatchNote));
            await LoadTruckTripsAsync();
            await LoadInventoryAsync();
        }
    }

    private async Task LoadCollectionAsync<T>(string path, string propertyName, ObservableCollection<T> collection, Func<JsonElement, T> factory)
    {
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, _apiBaseUrl + path);
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", BearerToken.Trim());
            using var response = await _http.SendAsync(request);
            var body = await response.Content.ReadAsStringAsync();
            if (!response.IsSuccessStatusCode) { Status = "Session denied"; Message = body; return; }
            using var document = JsonDocument.Parse(body);
            var rows = document.RootElement.GetProperty(propertyName);
            collection.Clear();
            foreach (var row in rows.EnumerateArray()) collection.Add(factory(row));
            Status = "Session active";
            Message = $"{collection.Count} operational records loaded.";
        }
        catch (Exception error) when (error is HttpRequestException or TaskCanceledException)
        {
            ReportUnreachable();
        }
    }

    private async Task<bool> PostJsonAsync(string path, string json, string successMessage)
    {
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, _apiBaseUrl + path);
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", BearerToken.Trim());
            request.Content = new StringContent(json, System.Text.Encoding.UTF8, "application/json");
            using var response = await _http.SendAsync(request);
            var body = await response.Content.ReadAsStringAsync();
            Status = response.IsSuccessStatusCode ? "Operation accepted" : "Operation denied";
            Message = response.IsSuccessStatusCode ? successMessage : body;
            return response.IsSuccessStatusCode;
        }
        catch (Exception error) when (error is HttpRequestException or TaskCanceledException)
        {
            ReportUnreachable();
            return false;
        }
    }

    private void ReportUnreachable()
    {
        Status = "API unavailable";
        Message = "The configured API could not be reached. A create request may or may not have been received, so reload before retrying.";
    }

    private void OnPropertyChanged([CallerMemberName] string? name = null) => PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(name));
}

public sealed class InventoryBalanceView
{
    public string LocationId { get; init; } = "";
    public string CylinderTypeId { get; init; } = "";
    public string InventoryState { get; init; } = "";
    public int Quantity { get; init; }
}

public sealed class ConsignmentView
{
    public string Id { get; init; } = "";
    public string Status { get; init; } = "";
    public string ChallanReference { get; init; } = "";
}

public sealed class TruckTripView
{
    public string Id { get; init; } = "";
    public string TripNumber { get; init; } = "";
    public string Status { get; init; } = "";
    public string DriverName { get; init; } = "";
}

public sealed class LookupOption
{
    public string Id { get; init; } = "";
    public string Name { get; init; } = "";
    public string LocationType { get; init; } = "";
    public override string ToString() => Name;
}

public sealed class ActivityMonthGroup
{
    public string MonthYear { get; init; } = "";
    public ObservableCollection<ActivityView> Events { get; } = [];
}

public sealed class ActivityView
{
    public string ActorName { get; init; } = "";
    public string ActorRole { get; init; } = "";
    public string Action { get; init; } = "";
    public string CylinderTypeId { get; init; } = "";
    public int Quantity { get; init; }
    public string Timestamp { get; init; } = "";
    public string DateLabel { get; init; } = "";
    public string TimeLabel { get; init; } = "";
    public string Note { get; init; } = "";
    public string Summary => Quantity > 0 ? Quantity + " · " + CylinderTypeId : CylinderTypeId;
}

public sealed class DispatchLineView
{
    public string CylinderTypeId { get; set; } = "";
    public int Quantity { get; set; }
}
