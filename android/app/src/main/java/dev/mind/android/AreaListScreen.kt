package dev.mind.android

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

/**
 * The one navigation surface: every area the extension has, in its order.
 *
 * A row that opens an area this build does not have yet is still tappable and
 * says where to read the same thing today, so the list never claims the phone
 * shows something it does not.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AreaListScreen(session: Session, onOpen: (Area) -> Unit, onUnpaired: () -> Unit) {
    Scaffold(
        topBar = { TopAppBar(title = { Text("mind") }) },
    ) { padding ->
        LazyColumn(modifier = Modifier.fillMaxSize().padding(padding)) {
            item(key = "device") { DeviceCard(session) }
            Areas.rows.forEach { row ->
                when (row) {
                    is NavRow.Section -> item(key = row.area.id) { AreaRow(row.area, onOpen) }
                    is NavRow.Group -> {
                        item(key = "group:${row.group.id}") { GroupHeader(row.group.label) }
                        items(row.areas, key = { area -> area.id }) { area -> AreaRow(area, onOpen) }
                    }
                }
            }
            item(key = "unpair") { UnpairFooter(session, onUnpaired) }
        }
    }
}

@Composable
private fun DeviceCard(session: Session) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text(
            session.deviceName.ifBlank { "Paired phone" },
            style = MaterialTheme.typography.titleMedium,
        )
        Text(
            "Permissions: " +
                session.grants.scopes.sorted().joinToString(", ").ifBlank { "none" },
            style = MaterialTheme.typography.bodySmall,
        )
        Text(
            "Only what these allow is offered; change them in VS Code → mind → Devices.",
            style = MaterialTheme.typography.bodySmall,
        )
        HorizontalDivider(modifier = Modifier.padding(top = 8.dp))
    }
}

@Composable
private fun GroupHeader(label: String) {
    Text(
        label,
        style = MaterialTheme.typography.labelLarge,
        modifier = Modifier.padding(start = 16.dp, top = 16.dp, bottom = 4.dp),
    )
}

@Composable
private fun AreaRow(area: Area, onOpen: (Area) -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable { onOpen(area) }
            .padding(horizontal = 16.dp, vertical = 14.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(area.label, style = MaterialTheme.typography.bodyLarge)
        if (area.status == AreaStatus.Later) {
            Text(
                "not yet",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
    HorizontalDivider()
}

@Composable
private fun UnpairFooter(session: Session, onUnpaired: () -> Unit) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        TextButton(onClick = onUnpaired) { Text("Unpair this phone") }
        Text(
            "This forgets the token and the cached queue on the phone. Revoke " +
                "${session.deviceName.ifBlank { "this device" }} in VS Code → mind → Devices " +
                "so the server stops accepting it.",
            style = MaterialTheme.typography.bodySmall,
        )
    }
}