# Compare generated CocoaPods metadata to the source-controlled dependency lock.
require 'yaml'

original, generated = ARGV.map { |path| YAML.safe_load_file(path, permitted_classes: [Symbol]) }
original_checksums = original.fetch('SPEC CHECKSUMS')
generated_checksums = generated.fetch('SPEC CHECKSUMS')

abort 'CocoaPods dependency lock fields changed' unless
  original.reject { |key, _| key == 'SPEC CHECKSUMS' } ==
  generated.reject { |key, _| key == 'SPEC CHECKSUMS' }
abort 'CocoaPods specification set changed' unless original_checksums.keys.sort == generated_checksums.keys.sort

changed = original_checksums.keys.reject { |name| original_checksums[name] == generated_checksums[name] }
externals = original.fetch('EXTERNAL SOURCES')
changed.each do |name|
  external = externals.fetch(name, {})
  path = external[:path] || external[:podspec] || external[':path'] || external[':podspec']
  unless path.is_a?(String) && path.start_with?('../node_modules/', 'build/generated/', './build/generated/')
    abort 'CocoaPods checksum changed outside the pinned local sources'
  end
end
puts "CocoaPods lock verified with #{changed.length} regenerated local specification checksums."
