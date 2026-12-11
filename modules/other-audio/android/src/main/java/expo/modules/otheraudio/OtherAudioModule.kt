package expo.modules.otheraudio

import android.content.Context
import android.media.AudioManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class OtherAudioModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("OtherAudio")
    Events("onChange")

    // Also counts our own playback, so only ask while our soundtrack is paused.
    Function("isPlaying") {
      val audio = appContext.reactContext?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
      audio?.isMusicActive ?: false
    }
  }
}
