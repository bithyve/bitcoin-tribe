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
outside = changed.reject do |name|
  external = externals.fetch(name, {})
  path = external[:path] || external[:podspec] || external[':path'] || external[':podspec']
  path.is_a?(String) && path.start_with?('../node_modules/', 'build/generated/', './build/generated/')
end
unless outside.empty?
  digest = /\A[0-9a-f]{40}\z/
  warn "unreviewed_registry_spec_checksum_count=#{outside.length}"
  outside.sort.each do |name|
    previous = original_checksums.fetch(name)
    observed = generated_checksums.fetch(name)
    if name.match?(/\A[A-Za-z0-9_.+\-]+\z/) && [previous, observed].all? { |hash| hash.match?(digest) }
      warn "registry_spec_checksum name=#{name} previous=#{previous} observed=#{observed}"
    end
  end
  abort 'CocoaPods checksum changed outside the pinned local sources'
end
puts "CocoaPods lock verified with #{changed.length} regenerated local specification checksums."
