import ExpoModulesCore

public class ConsentRecordModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ConsentRecord")

    // IAB TCF: a consent tool (Google UMP) writes IABTCF_gdprApplies = 1 once GDPR applies to this player.
    // -1 when there is no record yet.
    Function("gdprApplies") { () -> Int in
      let value = UserDefaults.standard.object(forKey: "IABTCF_gdprApplies")
      if let n = value as? NSNumber { return n.intValue }
      if let s = value as? String, let n = Int(s) { return n }
      return -1
    }
  }
}
