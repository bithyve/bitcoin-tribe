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
# The AppAuth 2.0.0 registry spec added only its deprecated flag.
# https://github.com/CocoaPods/Specs/blob/master/Specs/b/b/9/AppAuth/2.0.0/AppAuth.podspec.json
reviewed_registry = {
  'AppAuth' => %w[1c1a8afa7e12f2ec3a294d9882dfa5ab7d3cb063 3147509b510313b43ce49b34af43c5bded8d2ee7],
}
registry_changes = changed.select do |name|
  reviewed_registry[name] == [original_checksums[name], generated_checksums[name]]
end
local_changes = changed - registry_changes
outside = local_changes.reject do |name|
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
puts "CocoaPods lock verified with #{local_changes.length} regenerated local specification checksums."
puts "Reviewed CocoaPods registry metadata changes verified: #{registry_changes.sort.join(', ')}." unless registry_changes.empty?
