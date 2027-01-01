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
    public string BearerToken { get => _bearerToken; set { _bearerToken = value; OnPropertyChanged(); } }
    public string Status { get => _status; set { _status = value; OnPropertyChanged(); } }
    public string Message { get => _message; set { _message = value; OnPropertyChanged(); } }
    public string TripNumber { get; set; } = "";
    public string TruckLocationId { get; set; } = "";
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
            Status = "Session active";
            Message = $"{Balances.Count} authoritative balance records loaded.";
        }
        catch (Exception error) when (error is HttpRequestException or TaskCanceledException)
        {
            Status = "API unavailable";
            Message = "The local or configured API could not be reached.";
        }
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
            Status = element.GetProperty("status").GetString() ?? ""
        });
    }

    public async Task CreateConsignmentAsync()
    {
        if (await PostJsonAsync("/api/v1/plant-consignments", JsonSerializer.Serialize(new { challan_reference = string.IsNullOrWhiteSpace(ChallanReference) ? null : ChallanReference, expected_filled_quantity = ExpectedFilledQuantity, empty_quantity_dispatched = 0 }, OmitNulls), "Consignment created."))
            await LoadConsignmentsAsync();
    }

    public async Task CreateTruckTripAsync()
    {
        if (await PostJsonAsync("/api/v1/truck-trips", JsonSerializer.Serialize(new { trip_number = TripNumber, truck_location_id = TruckLocationId }), "Truck trip created."))
            await LoadTruckTripsAsync();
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
}
