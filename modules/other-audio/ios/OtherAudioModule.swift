import AVFoundation
import ExpoModulesCore

public class OtherAudioModule: Module {
  private var observer: NSObjectProtocol?

  public func definition() -> ModuleDefinition {
    Name("OtherAudio")
    Events("onChange")

    // Apple's hint for games: true while another app plays audio that the
    // player chose over ours (music, podcasts), so our soundtrack can yield.
    Function("isPlaying") { () -> Bool in
      AVAudioSession.sharedInstance().secondaryAudioShouldBeSilencedHint
    }

    OnStartObserving {
      self.observer = NotificationCenter.default.addObserver(
        forName: AVAudioSession.silenceSecondaryAudioHintNotification,
        object: AVAudioSession.sharedInstance(),
        queue: .main
      ) { [weak self] note in
        let raw = note.userInfo?[AVAudioSessionSilenceSecondaryAudioHintTypeKey] as? UInt
        let type = raw.flatMap { AVAudioSession.SilenceSecondaryAudioHintType(rawValue: $0) }
        self?.sendEvent("onChange", ["playing": type == .begin])
      }
    }

    OnStopObserving {
      if let observer = self.observer {
        NotificationCenter.default.removeObserver(observer)
      }
      self.observer = nil
    }
  }
}
