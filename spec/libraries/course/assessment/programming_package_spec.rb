# frozen_string_literal: true
require 'rails_helper'

RSpec.describe Course::Assessment::ProgrammingPackage do
  self::PACKAGE_PATH = File.join(Rails.root,
                                 'spec/fixtures/course/programming_question_template.zip')
  self::ADDITIONAL_PACKAGE_PATH = File.join(Rails.root,
                                            'spec/fixtures/course/programming_question_template_with_add_files.zip')
  self::EMPTY_PACKAGE_PATH = File.join(Rails.root,
                                       'spec/fixtures/course/' \
                                       'empty_programming_question_template.zip')
  # Built with the `zip` CLI so that nested directories are stored as their own entries, which is
  # what archivers such as Finder and Info-ZIP produce. Reading such an entry yields
  # Zip::NullInputStream, which does not respond to #read.
  self::NESTED_PACKAGE_PATH =
    File.join(Rails.root, 'spec/fixtures/course/programming_question_template_nested_directories.zip')

  def temp_package_path
    package_dir = Rails.application.config.x.temp_folder.join('spec/packages')
    FileUtils.mkdir_p(package_dir)
    package_dir.join("programming_package_#{SecureRandom.hex}").to_s
  end

  def open_package(path)
    Course::Assessment::ProgrammingPackage.new(path)
  end

  let(:package_path) { self.class::PACKAGE_PATH }
  subject { open_package(package_path) }

  describe '#initialize' do
    context 'when a file path is specified' do
      it 'opens the file' do
        expect(subject.submission_files).not_to be_empty
      end
    end

    context 'when a File object is specified' do
      let(:package_path) { File.new(self.class::PACKAGE_PATH, 'rb') }
      after { package_path.close }
      it 'opens the file' do
        expect(subject.submission_files).not_to be_empty
      end
    end

    context 'when anything else is specified' do
      subject { open_package(3) }
      it 'fails with ArgumentError' do
        expect { subject }.to raise_error(ArgumentError)
      end
    end
  end

  describe '#path' do
    context 'when the package is not loaded' do
      context 'when a File name is given' do
        it 'returns the path to the package' do
          expect(subject.path).to eq(self.class::PACKAGE_PATH)
        end
      end

      context 'when a File is given' do
        let(:package_path) { File.new(self.class::PACKAGE_PATH, 'rb') }
        after { package_path.close }
        it 'returns the path to the File' do
          expect(subject.path).to eq(self.class::PACKAGE_PATH)
        end
      end
    end

    context 'when the package is loaded' do
      it 'returns the path to the package' do
        subject.valid?
        expect(subject.path).to eq(self.class::PACKAGE_PATH)
      end
    end
  end

  describe '#close' do
    let(:package_path) { temp_package_path }
    before do
      FileUtils.copy(self.class::PACKAGE_PATH, package_path)
    end

    it 'persists changes to the package' do
      subject.submission_files = {}
      subject.close
      expect(open_package(package_path).submission_files).to be_empty
    end
  end

  describe '#save' do
    let(:package_path) { temp_package_path }
    before do
      FileUtils.copy(self.class::PACKAGE_PATH, package_path)
    end

    it 'persists changes to the package' do
      subject.submission_files = {}
      subject.close
      expect(open_package(package_path).submission_files).to be_empty
    end
  end

  describe '#valid?' do
    let(:package_path) { temp_package_path }
    let(:package_to_copy) { self.class::PACKAGE_PATH }
    before do
      FileUtils.copy(package_to_copy, package_path)
    end

    context 'when given a valid package' do
      it 'returns true' do
        expect(subject).to be_valid
      end
    end

    context 'when given an empty package' do
      let(:package_to_copy) { self.class::EMPTY_PACKAGE_PATH }
      it 'returns false' do
        expect(subject).not_to be_valid
      end
    end
  end

  describe '#submission_files' do
    it 'loads all the submission files' do
      expect(subject.submission_files).to eq(Pathname.new('__init__.py') => '')
    end

    context 'when the package contains nested directories' do
      let(:package_path) { self.class::NESTED_PACKAGE_PATH }

      it 'loads the nested files and skips the directory entries' do
        expect(subject.submission_files.keys).to match_array([Pathname.new('template.py'),
                                                              Pathname.new('pkg/__init__.py')])
      end
    end
  end

  describe '#submission_files=' do
    it 'replaces all existing submission files' do
      replacement = { Pathname.new('test.py') => 'test!' }
      expect((subject.submission_files = replacement)).to eq(replacement)
      expect(subject.submission_files).to eq(replacement)
    end
  end

  describe '#test_files' do
    let!(:package_path) { self.class::ADDITIONAL_PACKAGE_PATH }
    it 'loads all the test files' do
      expect(subject.test_files.keys).to match_array([Pathname.new('tests_folder_extra_file.py'),
                                                      Pathname.new('prepend.py'),
                                                      Pathname.new('append.py'),
                                                      Pathname.new('autograde.py')])
    end

    context 'when the package contains nested directories' do
      let!(:package_path) { self.class::NESTED_PACKAGE_PATH }

      it 'loads the nested files and skips the directory entries' do
        expect(subject.test_files.keys).
          to match_array([Pathname.new('prepend.py'),
                          Pathname.new('append.py'),
                          Pathname.new('autograde.py'),
                          Pathname.new('__pycache__/autograde.cpython-34.pyc')])
      end

      it 'reads the content of the nested files' do
        expect(subject.test_files[Pathname.new('__pycache__/autograde.cpython-34.pyc')]).
          to eq("\x00\x01\x02\xFF".b)
      end
    end
  end

  describe '#solution_files' do
    context 'when the package contains nested directories' do
      let(:package_path) { self.class::NESTED_PACKAGE_PATH }

      it 'loads the nested files and skips the directory entries' do
        expect(subject.solution_files.keys).to match_array([Pathname.new('template.py'),
                                                            Pathname.new('pkg/__init__.py')])
      end
    end
  end

  describe '#main_files' do
    let!(:package_path) { self.class::ADDITIONAL_PACKAGE_PATH }
    it 'loads all the main files' do
      expect(subject.main_files.keys).to match_array([Pathname.new('root_folder_extra_file.py'),
                                                      Pathname.new('Makefile')])
    end
  end

  describe '#unzip_file' do
    # A folder holding the destination, so that anything written beside the destination is caught.
    let(:parent) { Dir.mktmpdir }
    let(:destination) { File.join(parent, 'destination') }
    after { FileUtils.remove_entry(parent) }

    def zip_with(entries)
      path = "#{temp_package_path}.zip"
      Zip::OutputStream.open(path) do |zip|
        entries.each do |name, content|
          zip.put_next_entry(name)
          zip.write(content)
        end
      end
      open_package(path)
    end

    def files_under(folder)
      Dir.glob('**/*', File::FNM_DOTMATCH, base: folder).reject { |path| File.basename(path) == '.' }
    end

    it 'extracts a nested file, and an empty one, making the folders the zip has no entries for' do
      zip_with('submission/templates/index.html' => '<html>', 'empty.py' => '').unzip_file(destination)

      expect(File.read(File.join(destination, 'submission/templates/index.html'))).to eq('<html>')
      expect(File.read(File.join(destination, 'empty.py'))).to eq('')
    end

    it 'makes nothing outside the destination for an entry that leads out of it' do
      zip_with('../escaped/nested/file.txt' => 'x', 'kept.txt' => 'y').unzip_file(destination)

      expect(files_under(parent)).to contain_exactly('destination', 'destination/kept.txt')
    end

    # An existing folder beside the destination whose name starts with the destination's, as in CVE-2026-85396.
    # The entry is nested, because folders are made before rubyzip, which also skips such an entry since 3.4.0.
    it 'writes nothing to a folder beside the destination that shares its name as a prefix' do
      beside = File.join(parent, 'destination_evil')
      FileUtils.mkdir_p(beside)

      zip_with('../destination_evil/nested/file.txt' => 'x', 'kept.txt' => 'y').unzip_file(destination)

      expect(files_under(beside)).to be_empty
      expect(files_under(destination)).to contain_exactly('kept.txt')
    end

    it 'writes nothing through a symlink in the destination that leads out of it' do
      outside = File.join(parent, 'outside')
      FileUtils.mkdir_p([outside, destination])
      File.symlink(outside, File.join(destination, 'link'))

      zip_with('link/nested/file.txt' => 'x', 'link/file.txt' => 'x').unzip_file(destination)

      expect(files_under(outside)).to be_empty
    end
  end

  describe '#ensure_file_open!' do
    context 'when the file cannot be opened' do
      it 'raises an IllegalStateError' do
        subject.instance_variable_set(:@path, nil)
        expect { subject.submission_files }.to raise_error(IllegalStateError)
      end
    end
  end
end
