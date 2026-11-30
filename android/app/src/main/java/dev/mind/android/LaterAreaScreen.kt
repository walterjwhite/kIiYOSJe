package dev.mind.android

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

/**
 * What an area this build does not have yet shows: what it holds, where to read
 * it now, and — for Devices — why the phone can never manage devices itself.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LaterAreaScreen(area: Area, session: Session, onBack: () -> Unit) {
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(area.label) },
                navigationIcon = { TextButton(onClick = onBack) { Text("Areas") } },
            )
        },
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .verticalScroll(rememberScrollState())
                .padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text("Not on this phone yet", style = MaterialTheme.typography.titleMedium)
            Text(area.summary, style = MaterialTheme.typography.bodyMedium)
            Text("Read it in VS Code → ${area.editor}.", style = MaterialTheme.typography.bodyMedium)

            if (area == Area.Devices) {
                Text(
                    "Listing, re-scoping and revoking devices stays in the editor by design: " +
                        "only the operator's own token may manage devices, so a lost phone " +
                        "cannot revoke the editor. This screen shows this phone's own name and " +
                        "permissions.",
                    style = MaterialTheme.typography.bodySmall,
                )
                Text(
                    "${session.deviceName.ifBlank { "This phone" }}: " +
                        session.grants.scopes.sorted().joinToString(", ").ifBlank { "no permissions" },
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
        }
    }
}