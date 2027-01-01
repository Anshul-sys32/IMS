package com.ims.android

import android.content.Context
import android.util.Base64
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.security.MessageDigest
import java.util.UUID

class ApiRepository(context: Context) {
    private val appContext = context.applicationContext
    // Debug uses the emulator bridge; release builds embed only a configured HTTPS API URL.
    private val baseUrl = BuildConfig.API_BASE_URL.trim().trimEnd('/').also { url ->
        require(url.startsWith("https://") || (BuildConfig.DEBUG && (url.startsWith("http://10.0.2.2") || url.startsWith("http://localhost")))) {
            "IMS release builds require a production HTTPS API URL."
        }
    }
    private val client = OkHttpClient()
    private val json = "application/json; charset=utf-8".toMediaType()

    var bearerToken: String?
        get() = SecurePreferences.get(appContext, "bearer")
        set(value) = SecurePreferences.put(appContext, "bearer", value)

    var deviceId: String?
        get() = SecurePreferences.get(appContext, "device_id")
        set(value) = SecurePreferences.put(appContext, "device_id", value)

    fun health(): Boolean {
        val response = client.newCall(Request.Builder().url("$baseUrl/api/v1/health").get().build()).execute()
        return response.use { it.isSuccessful }
    }

    fun completeEnrollment(code: String, deviceName: String): String? {
        val body = JSONObject().put("public_key", DeviceKeystore.publicJwk()).put("device_name", deviceName).toString()
        val request = Request.Builder().url("$baseUrl/api/v1/device-enrollments/$code/complete")
            .post(body.toRequestBody(json)).build()
        client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) return null
            val jsonBody = JSONObject(response.body?.string().orEmpty())
            val id = jsonBody.optJSONObject("device")?.optString("id")
            deviceId = id
            return id
        }
    }

    fun authenticate(): String? {
        val id = deviceId ?: return null
        val challengeBody = JSONObject().put("device_id", id).toString()
        val challengeRequest = Request.Builder().url("$baseUrl/api/v1/auth/challenges")
            .post(challengeBody.toRequestBody(json)).build()
        val challengeJson = client.newCall(challengeRequest).execute().use { response ->
            if (!response.isSuccessful) return null
            JSONObject(response.body?.string().orEmpty())
        }
        val challengeId = challengeJson.getString("challenge_id")
        val nonce = challengeJson.getString("challenge")
        val signature = Base64.encodeToString(DeviceKeystore.signSha256P1363(nonce.toByteArray()), Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
        val verifyBody = JSONObject().put("challenge_id", challengeId).put("nonce", nonce).put("signature", signature).toString()
        val verifyRequest = Request.Builder().url("$baseUrl/api/v1/auth/verify")
            .post(verifyBody.toRequestBody(json)).build()
        return client.newCall(verifyRequest).execute().use { response ->
            if (!response.isSuccessful) return null
            val token = JSONObject(response.body?.string().orEmpty()).getString("access_token")
            bearerToken = token
            token
        }
    }

    fun sync(payloadJson: String): Result<List<JSONObject>> {
        val token = bearerToken ?: return Result.failure(IllegalStateException("Not authenticated"))
        val body = JSONObject().put("transactions", org.json.JSONArray().put(JSONObject(payloadJson))).toString()
        val request = Request.Builder().url("$baseUrl/api/v1/sync/transactions")
            .header("Authorization", "Bearer $token")
            .post(body.toRequestBody(json)).build()
        // A network error or unreadable body is a failed attempt, so the entry stays queued.
        return try {
            client.newCall(request).execute().use { response ->
                val responseJson = JSONObject(response.body?.string().orEmpty())
                if (!response.isSuccessful) return Result.failure(IllegalStateException(responseJson.optJSONObject("error")?.optString("message") ?: "Sync failed"))
                val results = mutableListOf<JSONObject>()
                val array = responseJson.optJSONArray("results") ?: org.json.JSONArray()
                for (index in 0 until array.length()) results += array.getJSONObject(index)
                Result.success(results)
            }
        } catch (error: IOException) {
            Result.failure(error)
        } catch (error: JSONException) {
            Result.failure(error)
        }
    }

    fun locations(): List<Pair<String, String>> {
        val token = bearerToken ?: return emptyList()
        val request = Request.Builder().url("$baseUrl/api/v1/locations")
            .header("Authorization", "Bearer $token").get().build()
        client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) return emptyList()
            val body = JSONObject(response.body?.string().orEmpty())
            val rows = body.optJSONArray("locations") ?: org.json.JSONArray()
            return buildList { for (index in 0 until rows.length()) { val row = rows.getJSONObject(index); if (row.optString("location_type") == "INNER_GODOWN" || row.optString("location_type") == "OUTER_GODOWN") add(row.getString("id") to row.getString("name")) } }
        }
    }

    fun cylinderTypes(): List<Pair<String, String>> {
        val token = bearerToken ?: return emptyList()
        val request = Request.Builder().url("$baseUrl/api/v1/cylinder-types")
            .header("Authorization", "Bearer $token").get().build()
        client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) return emptyList()
            val body = JSONObject(response.body?.string().orEmpty())
            val rows = body.optJSONArray("cylinder_types") ?: org.json.JSONArray()
            return buildList { for (index in 0 until rows.length()) { val row = rows.getJSONObject(index); add(row.getString("id") to row.getString("name")) } }
        }
    }

    fun profile(): JSONObject? = authorizedGet("/api/v1/me")?.optJSONObject("user")

    fun balances(): List<JSONObject> {
        val rows = authorizedGet("/api/v1/inventory/balances")?.optJSONArray("balances") ?: return emptyList()
        return buildList { for (index in 0 until rows.length()) add(rows.getJSONObject(index)) }
    }

    fun trips(): List<JSONObject> {
        val rows = authorizedGet("/api/v1/truck-trips")?.optJSONArray("trips") ?: return emptyList()
        return buildList { for (index in 0 until rows.length()) add(rows.getJSONObject(index)) }
    }

    fun activity(): List<JSONObject> {
        val rows = authorizedGet("/api/v1/activity?limit=100")?.optJSONArray("activity") ?: return emptyList()
        return buildList { for (index in 0 until rows.length()) add(rows.getJSONObject(index)) }
    }

    fun adjustStock(locationId: String, cylinderTypeId: String, state: String, quantity: Int, reason: String, note: String) {
        val token = bearerToken ?: throw IOException("Not authenticated")
        val payload = JSONObject()
            .put("location_id", locationId)
            .put("cylinder_type_id", cylinderTypeId)
            .put("inventory_state", state)
            .put("adjustment_quantity", quantity)
            .put("reason", reason.ifBlank { "OTHER" })
        if (note.isNotBlank()) payload.put("note", note.trim())
        val request = Request.Builder().url("$baseUrl/api/v1/stock-adjustments")
            .header("Authorization", "Bearer $token").post(payload.toString().toRequestBody(json)).build()
        val adjustmentId = client.newCall(request).execute().use { response ->
            val body = JSONObject(response.body?.string().orEmpty())
            if (!response.isSuccessful) throw IOException(body.optJSONObject("error")?.optString("message") ?: "Adjustment request failed")
            body.getJSONObject("stock_adjustment").getString("id")
        }
        val approval = Request.Builder().url("$baseUrl/api/v1/stock-adjustments/$adjustmentId/approve")
            .header("Authorization", "Bearer $token").post("{}".toRequestBody(json)).build()
        client.newCall(approval).execute().use { response ->
            if (!response.isSuccessful) throw IOException(JSONObject(response.body?.string().orEmpty()).optJSONObject("error")?.optString("message") ?: "Adjustment approval failed")
        }
    }

    fun transferStock(sourceId: String, destinationId: String, cylinderTypeId: String, state: String, quantity: Int, note: String) {
        val token = bearerToken ?: throw IOException("Not authenticated")
        val payload = JSONObject()
            .put("source_location_id", sourceId)
            .put("destination_location_id", destinationId)
            .put("cylinder_type_id", cylinderTypeId)
            .put("inventory_state", state)
            .put("quantity", quantity)
        if (note.isNotBlank()) payload.put("note", note.trim())
        val request = Request.Builder().url("$baseUrl/api/v1/inventory/transfers")
            .header("Authorization", "Bearer $token").post(payload.toString().toRequestBody(json)).build()
        client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) throw IOException(JSONObject(response.body?.string().orEmpty()).optJSONObject("error")?.optString("message") ?: "Transfer failed")
        }
    }

    fun syncTripReport(tripId: String, payloadJson: String): JSONObject {
        val token = bearerToken ?: throw IOException("Not authenticated")
        val request = Request.Builder().url("$baseUrl/api/v1/truck-trips/$tripId/reconcile")
            .header("Authorization", "Bearer $token")
            .post(payloadJson.toRequestBody(json)).build()
        return client.newCall(request).execute().use { response ->
            val responseBody = JSONObject(response.body?.string().orEmpty())
            if (!response.isSuccessful) {
                val message = responseBody.optJSONObject("error")?.optString("message") ?: "Return report failed"
                throw ApiHttpException(response.code, message)
            }
            responseBody
        }
    }

    private fun authorizedGet(path: String): JSONObject? {
        val token = bearerToken ?: return null
        val request = Request.Builder().url("$baseUrl$path").header("Authorization", "Bearer $token").get().build()
        return client.newCall(request).execute().use { response ->
            val body = JSONObject(response.body?.string().orEmpty())
            if (!response.isSuccessful) throw IOException(body.optJSONObject("error")?.optString("message") ?: "Request failed")
            body
        }
    }

    companion object {
        fun payloadHash(payloadJson: String): String {
            val canonical = canonicalJson(JSONObject(payloadJson)).toString()
            val digest = MessageDigest.getInstance("SHA-256").digest(canonical.toByteArray(Charsets.UTF_8))
            return digest.joinToString("") { "%02x".format(it) }
        }

        private fun canonicalJson(value: JSONObject): JSONObject {
            val output = JSONObject()
            value.keys().asSequence().filter { it != "payload_hash" }.sorted().forEach { key ->
                val child = value.opt(key)
                output.put(key, when (child) {
                    is JSONObject -> canonicalJson(child)
                    is org.json.JSONArray -> canonicalArray(child)
                    else -> child
                })
            }
            return output
        }

        private fun canonicalArray(value: org.json.JSONArray): org.json.JSONArray {
            val output = org.json.JSONArray()
            for (index in 0 until value.length()) {
                val child = value.opt(index)
                output.put(when (child) {
                    is JSONObject -> canonicalJson(child)
                    is org.json.JSONArray -> canonicalArray(child)
                    else -> child
                })
            }
            return output
        }

        fun transactionPayload(clientTxId: String, cylinderTypeId: String, source: String, destination: String, quantity: Int): Pair<String, String> {
            val payload = JSONObject()
                .put("client_tx_id", clientTxId)
                .put("transaction_type", "TRANSFER")
                .put("cylinder_type_id", cylinderTypeId)
                .put("inventory_state_before", "FILLED_GOOD")
                .put("inventory_state_after", "FILLED_GOOD")
                .put("source_location_id", source)
                .put("destination_location_id", destination)
                .put("quantity", quantity)
                .put("client_timestamp", java.time.Instant.now().toString())
                .put("reason", "Android offline transfer")
            val canonical = payload.toString()
            val hash = payloadHash(canonical)
            payload.put("payload_hash", hash)
            return payload.toString() to hash
        }
    }
}

class ApiHttpException(val statusCode: Int, message: String) : IOException(message)
