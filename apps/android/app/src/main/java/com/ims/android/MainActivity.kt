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
import androidx.work.Constraints
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.json.JSONException
import java.io.IOException
import java.util.UUID

@OptIn(ExperimentalMaterial3Api::class)
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val repository = ApiRepository(this)
        val database = ImsDatabase.get(this)
        setContent {
            val queue by database.syncQueueDao().observeAll().collectAsState(initial = emptyList())
            var status by remember { mutableStateOf("Offline queue ready") }
            var enrollmentCode by remember { mutableStateOf("") }
            var quantity by remember { mutableStateOf("1") }
            var cylinderTypeId by remember { mutableStateOf("") }
            var sourceLocationId by remember { mutableStateOf("") }
            var destinationLocationId by remember { mutableStateOf("") }

            MaterialTheme {
                Scaffold(topBar = { TopAppBar(title = { Text("IMS Mobile") }) }) { padding ->
                    Column(Modifier.padding(padding).fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        OutlinedTextField(enrollmentCode, { enrollmentCode = it }, label = { Text("Enrollment code") }, modifier = Modifier.fillMaxWidth())
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(onClick = {
                                lifecycleScope.launch(Dispatchers.IO) {
                                    status = reportingNetworkErrors {
                                        val deviceId = repository.completeEnrollment(enrollmentCode.trim(), android.os.Build.MODEL)
                                        if (deviceId != null) "Device registered; administrator approval required" else "Enrollment failed"
                                    }
                                }
                            }) { Text("Enroll") }
                            Button(onClick = {
                                lifecycleScope.launch(Dispatchers.IO) {
                                    status = reportingNetworkErrors {
                                        if (repository.authenticate() != null) "Authenticated" else "Authentication failed"
                                    }
                                }
                            }) { Text("Authenticate") }
                        }
                        OutlinedTextField(cylinderTypeId, { cylinderTypeId = it }, label = { Text("Cylinder type ID") }, modifier = Modifier.fillMaxWidth())
                        OutlinedTextField(sourceLocationId, { sourceLocationId = it }, label = { Text("Source location ID") }, modifier = Modifier.fillMaxWidth())
                        OutlinedTextField(destinationLocationId, { destinationLocationId = it }, label = { Text("Destination location ID") }, modifier = Modifier.fillMaxWidth())
                        OutlinedTextField(quantity, { quantity = it.filter(Char::isDigit) }, label = { Text("Transfer quantity") }, modifier = Modifier.fillMaxWidth())
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(onClick = {
                                val amount = quantity.toIntOrNull() ?: 0
                                if (amount <= 0) { status = "Quantity must be positive"; return@Button }
                                lifecycleScope.launch(Dispatchers.IO) {
                                    if (cylinderTypeId.isBlank() || sourceLocationId.isBlank() || destinationLocationId.isBlank()) { status = "Cylinder and location IDs are required"; return@launch }
                                    val clientTxId = UUID.randomUUID().toString()
                                    val (payload, hash) = ApiRepository.transactionPayload(clientTxId, cylinderTypeId.trim(), sourceLocationId.trim(), destinationLocationId.trim(), amount)
                                    database.syncQueueDao().insert(SyncQueueEntity(clientTxId, payload, hash, "PENDING", java.time.Instant.now().toString()))
                                    status = "Queued for synchronization"
                                    scheduleSync()
                                }
                            }) { Text("Queue transfer") }
                            OutlinedButton(onClick = { scheduleSync(); status = "Synchronization requested" }) { Text("Sync now") }
                        }
                        Text(status)
                        Text("Pending and acknowledged queue", style = MaterialTheme.typography.titleMedium)
                        LazyColumn(modifier = Modifier.weight(1f)) {
                            items(queue) { entry ->
                                ElevatedCard(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                                    Column(Modifier.padding(12.dp)) {
                                        Text(entry.clientTxId.take(8), style = MaterialTheme.typography.labelLarge)
                                        Text("Status: ${entry.status}")
                                        entry.rejectionReason?.let { Text("Rejected: $it") }
                                        if (entry.status == "REJECTED" || entry.status == "REJECTED_RETRYABLE") {
                                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                                TextButton(onClick = {
                                                    lifecycleScope.launch(Dispatchers.IO) { database.syncQueueDao().retryRejected(entry.clientTxId); scheduleSync() }
                                                }) { Text("Retry") }
                                                TextButton(onClick = {
                                                    lifecycleScope.launch(Dispatchers.IO) { database.syncQueueDao().delete(entry.clientTxId) }
                                                }) { Text("Discard") }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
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

    private fun scheduleSync() {
        val constraints = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
        val request = OneTimeWorkRequestBuilder<SyncWorker>().setConstraints(constraints).build()
        WorkManager.getInstance(this).enqueue(request)
    }
}
