package dev.mind.android

/**
 * The permissions the paired token carries, in the server's vocabulary
 * (`packages/core/src/devices.ts`).
 *
 * The server enforces these on every request. This class only decides what the
 * phone offers: a control the token cannot use is hidden with [notice], not left
 * in place to fail on tap.
 */
data class Grants(val scopes: Set<String>) {
    fun allows(scope: String): Boolean = scope in scopes

    val canRead: Boolean get() = allows(READ)

    val canCapture: Boolean get() = allows(CAPTURE)

    val canSend: Boolean get() = allows(SEND)

    val canRender: Boolean get() = allows(RENDER)

    val canChangeSettings: Boolean get() = allows(SETTINGS)

    /** One line naming what is hidden and where to grant it; null when it is granted. */
    fun notice(scope: String, hidden: String): String? =
        if (allows(scope)) null else "This phone does not have the '$scope' permission, so $hidden. $WHERE"

    companion object {
        const val READ = "read"
        const val CAPTURE = "capture"
        const val SEND = "send"
        const val RENDER = "render"
        const val SETTINGS = "settings"

        /** The one place a permission is granted or taken away. */
        const val WHERE = "Grant it in VS Code → mind → Devices."

        fun of(scopes: Set<String>): Grants = Grants(scopes)

        val none: Grants = Grants(emptySet())
    }
}