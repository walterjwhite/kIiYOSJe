package dev.mind.android

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import kotlinx.coroutines.launch

/**
 * Pairing: an address, a six-digit code, and one explicit tap.
 *
 * [notice] carries the reason the app is back here, such as a revoked token. It
 * never holds the token itself.
 */
@Composable
fun PairScreen(notice: String?, onPaired: (Session) -> Unit) {
    var baseUrl by remember { mutableStateOf("http://192.168.1.20:8787") }
    var code by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    // Scanning only fills the two fields below; pairing itself stays an explicit
    // tap, so a code scanned by mistake is not spent.
    val scanner = rememberLauncherForActivityResult(ScanContract()) { result ->
        val scanned = result.contents?.let { PairingQr.parse(it) }
        when {
            scanned != null -> {
                baseUrl = scanned.baseUrl
                code = scanned.code
                error = null
            }
            result.contents != null ->
                error = "That is not a mind pairing code. Scan the one in VS Code → mind → Devices."
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text("Pair this phone", style = MaterialTheme.typography.headlineSmall)
        Text(
            "In VS Code open mind → Devices → + Add new Device, then scan the code shown " +
                "there. The phone gets its own token, with the permissions chosen there.",
            style = MaterialTheme.typography.bodySmall,
        )
        notice?.let {
            Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium)
        }

        OutlinedTextField(
            value = baseUrl,
            onValueChange = { baseUrl = it },
            label = { Text("Server address") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
            value = code,
            onValueChange = { entered -> code = entered.filter { it.isDigit() }.take(6) },
            label = { Text("Six-digit code") },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
            modifier = Modifier.fillMaxWidth(),
        )
        error?.let { Text(it, color = MaterialTheme.colorScheme.error) }

        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Button(
                enabled = !busy && code.length == 6 && baseUrl.isNotBlank(),
                onClick = {
                    busy = true
                    error = null
                    val normalized = baseUrl.trim().trimEnd('/')
                    scope.launch {
                        try {
                            val result = Minds.pair(normalized, code)
                            onPaired(Session(normalized, result.token, result.scopes, result.name))
                        } catch (e: Exception) {
                            error = e.message ?: "Pairing failed"
                        } finally {
                            busy = false
                        }
                    }
                },
            ) {
                Text(if (busy) "Pairing…" else "Pair")
            }
            OutlinedButton(
                onClick = {
                    scanner.launch(
                        ScanOptions().apply {
                            setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                            setPrompt("Scan the code in VS Code → mind → Devices")
                            setBeepEnabled(false)
                            setOrientationLocked(true)
                        },
                    )
                },
            ) {
                Text("Scan QR code")
            }
        }

        Text(
            "Cleartext HTTP is only permitted to private addresses. If this phone is not on " +
                "the same private network as the server, use a VPN or an HTTPS tunnel.",
            style = MaterialTheme.typography.bodySmall,
        )
    }
}