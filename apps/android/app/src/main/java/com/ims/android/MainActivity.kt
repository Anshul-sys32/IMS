package com.ims.android

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.*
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
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException

@OptIn(ExperimentalMaterial3Api::class)
class MainActivity : ComponentActivity() {
    private lateinit var repository: ApiRepository

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        repository = ApiRepository(this)
        setContent {
            var enrollmentCode by remember { mutableStateOf("") }
            var status by remember { mutableStateOf("Authenticate to load your IMS workspace.") }
            var profile by remember { mutableStateOf<JSONObject?>(null) }
            var balances by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
            var trips by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
            var selectedTrip by remember { mutableStateOf<JSONObject?>(null) }
            var loading by remember { mutableStateOf(false) }

            fun refreshWorkspace() {
                lifecycleScope.launch {
                    loading = true
                    try {
                        val result = withContext(Dispatchers.IO) {
                            Triple(repository.profile(), repository.balances(), repository.trips())
                        }
                        profile = result.first
                        balances = result.second
                        trips = result.third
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
                                            val lines = trip.optJSONArray("lines") ?: JSONArray()
                                            for (index in 0 until lines.length()) {
                                                val line = lines.optJSONObject(index) ?: continue
                                                Text(line.optString("cylinder_type_id") + ": " + line.optInt("quantity_taken") + " dispatched")
                                            }
                                            if (isFieldStaff && trip.optString("status") == "IN_PROGRESS") {
                                                Button(onClick = { selectedTrip = trip }) { Text("Submit return report") }
                                            }
                                        }
                                    }
                                }
                            }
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
                                    withContext(Dispatchers.IO) { repository.submitTripReport(trip.getString("id"), lines, note) }
                                    selectedTrip = null
                                    status = "Return report accepted; outer-godown stock updated."
                                    refreshWorkspace()
                                } catch (error: Exception) {
                                    status = error.message ?: "Return report failed"
                                }
                            }
                        }
                    )
                }
            }
        }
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
            Column(Modifier.heightIn(max = 520.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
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
