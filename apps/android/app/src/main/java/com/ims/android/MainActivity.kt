package com.ims.android

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import androidx.work.Constraints
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import java.time.Instant
import java.util.UUID
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException

@OptIn(ExperimentalMaterial3Api::class)
class MainActivity : ComponentActivity() {
    private lateinit var repository: ApiRepository
    private lateinit var database: ImsDatabase

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        repository = ApiRepository(this)
        database = ImsDatabase.get(this)
        setContent {
            val queuedReports by database.tripReportQueueDao().observeAll().collectAsState(initial = emptyList())
            var enrollmentCode by remember { mutableStateOf("") }
            var status by remember { mutableStateOf("Authenticate to load your IMS workspace.") }
            var profile by remember { mutableStateOf<JSONObject?>(null) }
            var balances by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
            var trips by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
            var locations by remember { mutableStateOf<List<Pair<String, String>>>(emptyList()) }
            var cylinderTypes by remember { mutableStateOf<List<Pair<String, String>>>(emptyList()) }
            var activity by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
            var selectedTrip by remember { mutableStateOf<JSONObject?>(null) }
            var loading by remember { mutableStateOf(false) }

            fun refreshWorkspace() {
                lifecycleScope.launch {
                    loading = true
                    try {
                        val result = withContext(Dispatchers.IO) {
                            WorkspaceData(repository.profile(), repository.balances(), repository.trips(), repository.locations(), repository.cylinderTypes(), repository.activity())
                        }
                        profile = result.profile
                        balances = result.balances
                        trips = result.trips
                        locations = result.locations
                        cylinderTypes = result.cylinderTypes
                        activity = result.activity
                        status = "Connected · " + (profile?.optString("display_name") ?: "User")
                    } catch (error: Exception) {
                        status = error.message ?: "Unable to load workspace"
                    } finally {
                        loading = false
                    }
                }
            }

            LaunchedEffect(Unit) {
                if (!repository.bearerToken.isNullOrBlank()) refreshWorkspace()
            }

            MaterialTheme {
                Scaffold(topBar = {
                    TopAppBar(title = { Text("IMS · " + (profile?.optString("role") ?: "Mobile")) })
                }) { padding ->
                    Column(
                        Modifier.padding(padding).fillMaxSize().padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        if (profile == null) {
                            OutlinedTextField(enrollmentCode, { enrollmentCode = it }, label = { Text("Enrollment code") }, modifier = Modifier.fillMaxWidth())
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Button(onClick = {
                                    lifecycleScope.launch(Dispatchers.IO) {
                                        status = reportingNetworkErrors {
                                            val deviceId = repository.completeEnrollment(enrollmentCode.trim(), android.os.Build.MODEL)
                                            if (deviceId != null) "Device registered; administrator approval required" else "Enrollment failed"
                                        }
                                    }
                                }) { Text("Enroll device") }
                                Button(onClick = {
                                    lifecycleScope.launch {
                                        status = withContext(Dispatchers.IO) {
                                            if (repository.authenticate() != null) "Authenticated" else "Authentication failed"
                                        }
                                        if (repository.bearerToken != null) refreshWorkspace()
                                    }
                                }) { Text("Authenticate") }
                            }
                        } else {
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Column {
                                    Text(profile?.optString("display_name").orEmpty(), style = MaterialTheme.typography.titleLarge)
                                    Text(profile?.optString("role").orEmpty(), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary)
                                }
                                OutlinedButton(onClick = { refreshWorkspace() }, enabled = !loading) { Text("Refresh") }
                            }
                            val isFieldStaff = profile?.optString("role") == "STAFF" || profile?.optString("role") == "DRIVER"
                            Text(
                                if (isFieldStaff) "Field workspace · outer godown and assigned truck dispatches only"
                                else "Administrator workspace · distributor inventory overview",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            Text("Stock overview", style = MaterialTheme.typography.titleMedium)
                            LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                if (!isFieldStaff) {
                                    item {
                                        AdminStockActions(
                                            locations = locations,
                                            cylinderTypes = cylinderTypes,
                                            onAdjust = { location, type, state, quantity, reason, note ->
                                                lifecycleScope.launch {
                                                    try {
                                                        withContext(Dispatchers.IO) { repository.adjustStock(location, type, state, quantity, reason, note) }
                                                        status = "Stock adjustment posted."
                                                        refreshWorkspace()
                                                    } catch (error: Exception) { status = error.message ?: "Adjustment failed" }
                                                }
                                            },
                                            onTransfer = { source, destination, type, state, quantity, note ->
                                                lifecycleScope.launch {
                                                    try {
                                                        withContext(Dispatchers.IO) { repository.transferStock(source, destination, type, state, quantity, note) }
                                                        status = "Godown transfer posted."
                                                        refreshWorkspace()
                                                    } catch (error: Exception) { status = error.message ?: "Transfer failed" }
                                                }
                                            }
                                        )
                                    }
                                }
                                items(balances) { row ->
                                    ElevatedCard(Modifier.fillMaxWidth()) {
                                        Column(Modifier.padding(12.dp)) {
                                            Text(row.optString("cylinder_type_id"), style = MaterialTheme.typography.titleSmall)
                                            Text(row.optString("inventory_state") + " · " + row.optInt("quantity") + " cylinders")
                                            Text("Location: " + row.optString("location_id"), style = MaterialTheme.typography.labelSmall)
                                        }
                                    }
                                }
                                item { Text(if (isFieldStaff) "My assigned dispatches" else "Truck dispatches", style = MaterialTheme.typography.titleMedium) }
                                items(trips) { trip ->
                                    ElevatedCard(Modifier.fillMaxWidth()) {
                                        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                            Text(trip.optString("trip_number"), style = MaterialTheme.typography.titleSmall)
                                            Text("Status: " + trip.optString("status"))
                                            Text("Driver: " + trip.optString("driver_name") + " · " + trip.optString("driver_role"), style = MaterialTheme.typography.labelSmall)
                                            val lines = trip.optJSONArray("lines") ?: JSONArray()
                                            for (index in 0 until lines.length()) {
                                                val line = lines.optJSONObject(index) ?: continue
                                                Text(line.optString("cylinder_type_id") + ": " + line.optInt("quantity_taken") + " dispatched")
                                            }
                                            if (isFieldStaff && trip.optString("status") == "IN_PROGRESS") {
                                                if (queuedReports.any { it.tripId == trip.optString("id") && it.status == "PENDING" }) {
                                                    Text("Return report saved on this device · waiting to sync", color = MaterialTheme.colorScheme.primary)
                                                } else {
                                                    Button(onClick = { selectedTrip = trip }) { Text("Submit return report") }
                                                }
                                            }
                                        }
                                    }
                                }
                                item { Text(if (isFieldStaff) "My activity" else "Recent activity", style = MaterialTheme.typography.titleMedium) }
                                items(activity) { event ->
                                    ElevatedCard(Modifier.fillMaxWidth()) {
                                        Column(Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                            Text(event.optString("transaction_type"), style = MaterialTheme.typography.titleSmall)
                                            Text(event.optString("actor_name") + " · " + event.optString("actor_role") + " · " + event.optString("server_timestamp"), style = MaterialTheme.typography.labelSmall)
                                            val note = event.optString("reason")
                                            if (note.isNotBlank() && note != "null") Text(note, style = MaterialTheme.typography.bodySmall)
                                        }
                                    }
                                }
                            }
                        }
                        if (queuedReports.isNotEmpty()) {
                            Text("Return reports: " + queuedReports.count { it.status == "PENDING" } + " pending · " + queuedReports.count { it.status == "ACCEPTED" } + " synced · " + queuedReports.count { it.status == "REJECTED" } + " need attention", style = MaterialTheme.typography.labelSmall)
                        }
                        Text(status, style = MaterialTheme.typography.bodySmall)
                    }
                }
                selectedTrip?.let { trip ->
                    TripReportDialog(
                        trip = trip,
                        onDismiss = { selectedTrip = null },
                        onSubmit = { lines, note ->
                            lifecycleScope.launch {
                                status = "Submitting return report…"
                                try {
                                    val reportId = UUID.randomUUID().toString()
                                    val payload = JSONObject()
                                        .put("report_id", reportId)
                                        .put("lines", JSONArray().also { array -> lines.forEach(array::put) })
                                    if (note.isNotBlank()) payload.put("note", note.trim())
                                    withContext(Dispatchers.IO) {
                                        database.tripReportQueueDao().insert(
                                            TripReportQueueEntity(reportId, trip.getString("id"), payload.toString(), "PENDING", Instant.now().toString())
                                        )
                                    }
                                    selectedTrip = null
                                    status = "Return report saved locally. It will sync when internet is available."
                                    scheduleSync()
                                } catch (error: Exception) {
                                    status = error.message ?: "Could not save return report"
                                }
                            }
                        }
                    )
                }
            }
        }
    }

    private fun scheduleSync() {
        val constraints = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
        val request = OneTimeWorkRequestBuilder<SyncWorker>().setConstraints(constraints).build()
        WorkManager.getInstance(this).enqueue(request)
    }

    private fun reportingNetworkErrors(call: () -> String): String = try {
        call()
    } catch (error: IOException) {
        "Cannot reach the server. Check your connection and try again."
    } catch (error: JSONException) {
        "The server sent an unreadable response."
    }
}

private data class ReturnLineInput(
    val cylinderTypeId: String,
    val quantityTaken: Int,
    val sold: String = "0",
    val emptyReturned: String = "0",
    val damagedReturned: String = "0"
)

@Composable
private fun TripReportDialog(
    trip: JSONObject,
    onDismiss: () -> Unit,
    onSubmit: (List<JSONObject>, String) -> Unit
) {
    val source = trip.optJSONArray("lines") ?: JSONArray()
    val inputs = remember(trip) {
        mutableStateListOf<ReturnLineInput>().apply {
            for (index in 0 until source.length()) {
                val line = source.optJSONObject(index) ?: continue
                add(ReturnLineInput(line.optString("cylinder_type_id"), line.optInt("quantity_taken")))
            }
        }
    }
    var note by remember(trip) { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Truck return · " + trip.optString("trip_number")) },
        text = {
            Column(Modifier.heightIn(max = 520.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Record sold cylinders and the empty/damaged cylinders physically returned.")
                inputs.forEachIndexed { index, line ->
                    ElevatedCard {
                        Column(Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text(line.cylinderTypeId + " · " + line.quantityTaken + " filled dispatched", style = MaterialTheme.typography.titleSmall)
                            OutlinedTextField(line.sold, { value -> inputs[index] = line.copy(sold = value.filter(Char::isDigit)) }, label = { Text("Sold / delivered") }, singleLine = true)
                            OutlinedTextField(line.emptyReturned, { value -> inputs[index] = line.copy(emptyReturned = value.filter(Char::isDigit)) }, label = { Text("Good empties returned") }, singleLine = true)
                            OutlinedTextField(line.damagedReturned, { value -> inputs[index] = line.copy(damagedReturned = value.filter(Char::isDigit)) }, label = { Text("Damaged empties returned") }, singleLine = true)
                            Text("Unsold filled cylinders calculated automatically: " + (line.quantityTaken - (line.sold.toIntOrNull() ?: 0)).coerceAtLeast(0))
                        }
                    }
                }
                OutlinedTextField(note, { note = it }, label = { Text("Note (optional)") }, modifier = Modifier.fillMaxWidth(), minLines = 2)
            }
        },
        confirmButton = {
            Button(onClick = {
                val payload = inputs.map { line ->
                    JSONObject()
                        .put("cylinder_type_id", line.cylinderTypeId)
                        .put("quantity_sold", line.sold.toIntOrNull() ?: 0)
                        .put("good_empty_returned", line.emptyReturned.toIntOrNull() ?: 0)
                        .put("damaged_empty_returned", line.damagedReturned.toIntOrNull() ?: 0)
                }
                onSubmit(payload, note)
            }) { Text("Submit report") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}

private data class WorkspaceData(
    val profile: JSONObject?,
    val balances: List<JSONObject>,
    val trips: List<JSONObject>,
    val locations: List<Pair<String, String>>,
    val cylinderTypes: List<Pair<String, String>>,
    val activity: List<JSONObject>
)

@Composable
private fun OptionPicker(label: String, options: List<Pair<String, String>>, selected: String, onSelect: (String) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    Box {
        OutlinedButton(onClick = { expanded = true }, modifier = Modifier.fillMaxWidth()) {
            Text(options.firstOrNull { it.first == selected }?.second ?: label)
        }
        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
            options.forEach { option ->
                DropdownMenuItem(text = { Text(option.second) }, onClick = { onSelect(option.first); expanded = false })
            }
        }
    }
}

@Composable
private fun AdminStockActions(
    locations: List<Pair<String, String>>,
    cylinderTypes: List<Pair<String, String>>,
    onAdjust: (String, String, String, Int, String, String) -> Unit,
    onTransfer: (String, String, String, String, Int, String) -> Unit
) {
    var adjustmentLocation by remember { mutableStateOf("") }
    var adjustmentType by remember { mutableStateOf("") }
    var adjustmentState by remember { mutableStateOf("EMPTY_GOOD") }
    var adjustmentQuantity by remember { mutableStateOf("") }
    var adjustmentReason by remember { mutableStateOf("PHYSICAL_COUNT_CORRECTION") }
    var adjustmentNote by remember { mutableStateOf("") }
    var source by remember { mutableStateOf("") }
    var destination by remember { mutableStateOf("") }
    var transferType by remember { mutableStateOf("") }
    var transferState by remember { mutableStateOf("EMPTY_GOOD") }
    var transferQuantity by remember { mutableStateOf("") }
    var transferNote by remember { mutableStateOf("") }
    val states = listOf("FILLED_GOOD", "EMPTY_GOOD", "FILLED_DAMAGED", "EMPTY_DAMAGED").map { it to it }
    LaunchedEffect(locations, cylinderTypes) {
        if (adjustmentLocation.isBlank()) adjustmentLocation = locations.firstOrNull()?.first.orEmpty()
        if (source.isBlank()) source = locations.firstOrNull()?.first.orEmpty()
        if (destination.isBlank()) destination = locations.getOrNull(1)?.first.orEmpty()
        if (adjustmentType.isBlank()) adjustmentType = cylinderTypes.firstOrNull()?.first.orEmpty()
        if (transferType.isBlank()) transferType = cylinderTypes.firstOrNull()?.first.orEmpty()
    }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        ElevatedCard {
            Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Stock adjustment", style = MaterialTheme.typography.titleMedium)
                Text("Independent increase or decrease in either godown.", style = MaterialTheme.typography.bodySmall)
                OptionPicker("Select godown", locations, adjustmentLocation) { adjustmentLocation = it }
                OptionPicker("Select cylinder type", cylinderTypes, adjustmentType) { adjustmentType = it }
                OptionPicker("Condition", states, adjustmentState) { adjustmentState = it }
                OutlinedTextField(adjustmentQuantity, { adjustmentQuantity = it.filter { ch -> ch == '-' || ch.isDigit() } }, label = { Text("Signed quantity (+ / -)") }, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(adjustmentReason, { adjustmentReason = it }, label = { Text("Reason") }, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(adjustmentNote, { adjustmentNote = it }, label = { Text("Note (optional)") }, modifier = Modifier.fillMaxWidth())
                Button(onClick = { adjustmentQuantity.toIntOrNull()?.takeIf { it != 0 }?.let { onAdjust(adjustmentLocation, adjustmentType, adjustmentState, it, adjustmentReason, adjustmentNote) } }, enabled = adjustmentLocation.isNotBlank() && adjustmentType.isNotBlank()) { Text("Post adjustment") }
            }
        }
        ElevatedCard {
            Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Transfer stock", style = MaterialTheme.typography.titleMedium)
                OptionPicker("From godown", locations, source) { source = it }
                OptionPicker("To godown", locations, destination) { destination = it }
                OptionPicker("Cylinder type", cylinderTypes, transferType) { transferType = it }
                OptionPicker("Condition", states, transferState) { transferState = it }
                OutlinedTextField(transferQuantity, { transferQuantity = it.filter(Char::isDigit) }, label = { Text("Quantity") }, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(transferNote, { transferNote = it }, label = { Text("Note (optional)") }, modifier = Modifier.fillMaxWidth())
                Button(onClick = { transferQuantity.toIntOrNull()?.takeIf { it > 0 }?.let { onTransfer(source, destination, transferType, transferState, it, transferNote) } }, enabled = source.isNotBlank() && destination.isNotBlank() && source != destination && transferType.isNotBlank()) { Text("Post transfer") }
            }
        }
    }
}
