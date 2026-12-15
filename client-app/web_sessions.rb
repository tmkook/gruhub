# Adapt only the two compiled sources in Pods. Never edit the shared pub cache.
def install_web_sessions(installer, platform)
  project = installer.pods_project
  target = project.targets.find { |t| t.name == "flutter_inappwebview_#{platform}" }
  raise 'WebView plugin missing; cannot guarantee session isolation' unless target
  folder = installer.sandbox.root + 'GrupaySessions'
  folder.mkpath
  group = project.new_group('GrupaySessions', 'GrupaySessions')
  registration = platform == :macos ? 'InAppWebViewFlutterPlugin.swift' : 'SwiftFlutterPlugin.swift'
  [registration, 'FlutterWebViewController.swift'].each do |name|
    file = target.source_build_phase.files.find { |f| f.file_ref.path.end_with?(name) }
    raise "Missing WebView source #{name}" unless file
    code = file.file_ref.real_path.read
    if name == registration
      anchor = 'self.registrar = registrar'
      messenger = platform == :macos ? 'registrar.messenger' : 'registrar.messenger()'
      addition = "GrupaySessions.register(#{messenger})"
    else
      anchor = 'let preWebviewConfiguration = InAppWebView.preWKWebViewConfiguration(settings: settings)'
      addition = 'preWebviewConfiguration.websiteDataStore = GrupaySessions.store(initialSettings["grupaySession"] as? String)'
    end
    raise "WebView plugin changed: #{name}" unless code.scan(anchor).size == 1
    (folder + name).write(code.sub(anchor, "#{anchor}\n        #{addition}"))
    file.file_ref = group.new_file(name)
  end
  target.source_build_phase.add_file_reference(project.new_file(File.join(__dir__, 'WebSessions.swift')))
end
