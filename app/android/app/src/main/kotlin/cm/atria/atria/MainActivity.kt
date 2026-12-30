package cm.atria.atria

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import kotlin.concurrent.thread

/**
 * Saves the files Atria makes in the phone's Downloads, and opens them
 * (lib/files/download.dart). Android 10 and later take a file into Downloads
 * without a permission; an older phone asks the person where to keep it.
 */
class MainActivity : FlutterActivity() {
    private var waiting: Pair<ByteArray, MethodChannel.Result>? = null

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "cm.atria/files").setMethodCallHandler { call, result ->
            when (call.method) {
                "save" -> save(call.argument("name")!!, call.argument("mime")!!, call.argument("bytes")!!, result)
                "open" -> result.success(open(call.argument("place")!!, call.argument("mime")!!))
                else -> result.notImplemented()
            }
        }
    }

    private fun save(name: String, mime: String, bytes: ByteArray, result: MethodChannel.Result) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            if (waiting != null) return result.error("busy", "another file is being saved", null)
            waiting = bytes to result
            val ask = Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType(mime)
                .putExtra(Intent.EXTRA_TITLE, name)
            try {
                @Suppress("DEPRECATION")
                startActivityForResult(ask, SAVE_AS)
            } catch (e: ActivityNotFoundException) {
                waiting = null
                result.error("nowhere", e.message, null)
            }
            return
        }
        thread {
            try {
                val about = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, name)
                    put(MediaStore.Downloads.MIME_TYPE, mime)
                    put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                    put(MediaStore.Downloads.IS_PENDING, 1)
                }
                val place = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, about)
                    ?: throw IllegalStateException("Downloads took no file")
                try {
                    contentResolver.openOutputStream(place)!!.use { it.write(bytes) }
                    about.clear()
                    about.put(MediaStore.Downloads.IS_PENDING, 0)
                    contentResolver.update(place, about, null, null)
                } catch (e: Exception) {
                    contentResolver.delete(place, null, null)
                    throw e
                }
                runOnUiThread { result.success(place.toString()) }
            } catch (e: Exception) {
                runOnUiThread { result.error("unsaved", e.message, null) }
            }
        }
    }

    @Deprecated("Android's older way, for phones before Android 10")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        val (bytes, result) = waiting.takeIf { requestCode == SAVE_AS } ?: run {
            @Suppress("DEPRECATION")
            return super.onActivityResult(requestCode, resultCode, data)
        }
        waiting = null
        val place = data?.data
        if (resultCode != Activity.RESULT_OK || place == null) return result.success(null)
        try {
            contentResolver.openOutputStream(place)!!.use { it.write(bytes) }
            result.success(place.toString())
        } catch (e: Exception) {
            result.error("unsaved", e.message, null)
        }
    }

    private fun open(place: String, mime: String): Boolean = try {
        startActivity(
            Intent(Intent.ACTION_VIEW)
                .setDataAndType(Uri.parse(place), mime)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION),
        )
        true
    } catch (e: ActivityNotFoundException) {
        false
    }

    private companion object {
        const val SAVE_AS = 4100
    }
}
