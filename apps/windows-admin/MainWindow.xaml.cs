using System.Windows;

namespace IMS.WindowsAdmin;

public partial class MainWindow : Window
{
    public MainWindow()
    {
        InitializeComponent();
        DataContext = new MainWindowViewModel();
    }

    private async void LoadInventory_Click(object sender, RoutedEventArgs e)
    {
        if (DataContext is MainWindowViewModel viewModel)
            await viewModel.LoadInventoryAsync();
    }

    private async void CreateConsignment_Click(object sender, RoutedEventArgs e)
    {
        if (DataContext is MainWindowViewModel viewModel) await viewModel.CreateConsignmentAsync();
    }

    private async void LoadConsignments_Click(object sender, RoutedEventArgs e)
    {
        if (DataContext is MainWindowViewModel viewModel) await viewModel.LoadConsignmentsAsync();
    }

    private async void CreateTrip_Click(object sender, RoutedEventArgs e)
    {
        if (DataContext is MainWindowViewModel viewModel) await viewModel.CreateTruckTripAsync();
    }

    private async void LoadTrips_Click(object sender, RoutedEventArgs e)
    {
        if (DataContext is MainWindowViewModel viewModel) await viewModel.LoadTruckTripsAsync();
    }

    private async void CreateStockAdjustment_Click(object sender, RoutedEventArgs e)
    {
        if (DataContext is MainWindowViewModel viewModel) await viewModel.CreateStockAdjustmentAsync();
    }

    private async void TransferStock_Click(object sender, RoutedEventArgs e)
    {
        if (DataContext is MainWindowViewModel viewModel) await viewModel.TransferStockAsync();
    }

    private void AddDispatchLine_Click(object sender, RoutedEventArgs e)
    {
        if (DataContext is MainWindowViewModel viewModel) viewModel.AddDispatchLine();
    }

    private async void LoadActivity_Click(object sender, RoutedEventArgs e)
    {
        if (DataContext is MainWindowViewModel viewModel) await viewModel.LoadActivityAsync();
    }
}
