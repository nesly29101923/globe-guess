package expo.modules.consentrecord

import android.content.Context
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ConsentRecordModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ConsentRecord")

    // IAB TCF: a consent tool (Google UMP) writes IABTCF_gdprApplies = 1 into the default SharedPreferences once
    // GDPR applies to this player. -1 when there is no record yet.
    Function("gdprApplies") {
      val context = appContext.reactContext ?: return@Function -1
      val prefs = context.getSharedPreferences(context.packageName + "_preferences", Context.MODE_PRIVATE)
      when (val value = prefs.all["IABTCF_gdprApplies"]) {
        is Int -> value
        is Long -> value.toInt()
        is String -> value.toIntOrNull() ?: -1
        is Boolean -> if (value) 1 else 0
        else -> -1
      }
    }
  }
}
