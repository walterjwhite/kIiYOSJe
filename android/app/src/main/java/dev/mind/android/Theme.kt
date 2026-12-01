package dev.mind.android

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

/**
 * The editor's accent: the violet the panels use for links and buttons.
 * The dark variant is lighter so it still reads against a dark surface.
 */
private val ACCENT = Color(0xFF6E56CF)
private val ACCENT_DARK = Color(0xFFA78BFA)

/**
 * The phone follows the system's light or dark setting. The light scheme is
 * Material's, with the editor's accent; the dark scheme uses the editor's dark
 * panel colours (near-black page, slightly lifted cards) so the two clients
 * look like the same product in either mode.
 */
private val LIGHT = lightColorScheme(
    primary = ACCENT,
    secondary = ACCENT,
    tertiary = ACCENT,
)

private val DARK = darkColorScheme(
    primary = ACCENT_DARK,
    onPrimary = Color(0xFF17131F),
    secondary = ACCENT_DARK,
    onSecondary = Color(0xFF17131F),
    tertiary = ACCENT_DARK,
    background = Color(0xFF17171B),
    onBackground = Color(0xFFE6E6EC),
    surface = Color(0xFF1E1E24),
    onSurface = Color(0xFFE6E6EC),
    surfaceVariant = Color(0xFF26262E),
    onSurfaceVariant = Color(0xFFB4B4C0),
    outline = Color(0xFF4A4A56),
    outlineVariant = Color(0xFF3A3A44),
    error = Color(0xFFFF8A8A),
    onError = Color(0xFF2B0F0F),
)

/** Applies [LIGHT] or [DARK] from the system's current setting. */
@Composable
fun MindTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = if (isSystemInDarkTheme()) DARK else LIGHT,
        content = content,
    )
}
