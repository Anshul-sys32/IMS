package com.ims.android

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec

object DeviceKeystore {
    private const val alias = "ims-device-p256"

    fun ensureKeyPair(): java.security.KeyPair {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val existing = store.getKey(alias, null)
        if (existing != null) {
            val cert = store.getCertificate(alias)
            return java.security.KeyPair(cert.publicKey, existing as java.security.PrivateKey)
        }
        val generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore")
        generator.initialize(
            KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY)
                .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256)
                .setUserAuthenticationRequired(false)
                .build()
        )
        val pair = generator.generateKeyPair()
        val certificate = store.getCertificate(alias)
        return java.security.KeyPair(certificate.publicKey, pair.private)
    }

    fun publicJwk(): String {
        val key = ensureKeyPair().public as ECPublicKey
        val encoded = key.w.affineX.toByteArray().let { stripLeadingZero(it) }
        val y = key.w.affineY.toByteArray().let { stripLeadingZero(it) }
        fun fixed(value: ByteArray): ByteArray = when {
            value.size == 32 -> value
            value.size < 32 -> ByteArray(32 - value.size) + value
            else -> value.takeLast(32).toByteArray()
        }
        val x64 = Base64.encodeToString(fixed(encoded), Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
        val y64 = Base64.encodeToString(fixed(y), Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
        return org.json.JSONObject()
            .put("kty", "EC").put("crv", "P-256").put("x", x64).put("y", y64)
            .toString()
    }

    fun signSha256P1363(data: ByteArray): ByteArray {
        val privateKey = ensureKeyPair().private
        val signature = java.security.Signature.getInstance("SHA256withECDSA")
        signature.initSign(privateKey)
        signature.update(data)
        val der = signature.sign()
        return derToP1363(der)
    }

    private fun stripLeadingZero(value: ByteArray): ByteArray {
        val start = value.indexOfFirst { it != 0.toByte() }.let { if (it < 0) 0 else it }
        return value.copyOfRange(start, value.size)
    }

    private fun derToP1363(der: ByteArray): ByteArray {
        var offset = 2
        val rLength = der[offset].toInt() and 0xff
        var rOffset = offset + 1
        var r = der.copyOfRange(rOffset, rOffset + rLength)
        rOffset += rLength
        r = stripLeadingZero(r)
        offset = rOffset
        val sLength = der[offset + 1].toInt() and 0xff
        var s = der.copyOfRange(offset + 2, offset + 2 + sLength)
        s = stripLeadingZero(s)
        val rFixed = if (r.size < 32) ByteArray(32 - r.size) + r else r.takeLast(32).toByteArray()
        val sFixed = if (s.size < 32) ByteArray(32 - s.size) + s else s.takeLast(32).toByteArray()
        return rFixed + sFixed
    }
}
